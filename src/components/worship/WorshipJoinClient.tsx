"use client";

import {
  ArrowRight,
  Check,
  LoaderCircle,
  ScanFace,
  ShieldCheck,
  UserRoundPlus,
} from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { partnerFetch } from "@/lib/partner/client-http";

type Preview = {
  authenticated: boolean;
  invitation: {
    departmentName: string;
    rosterDisplayName: string | null;
    inviterName: string;
    role: "coordinator" | "member";
    requiresPasskey: boolean;
  };
};

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export default function WorshipJoinClient({ token }: { token: string }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview["invitation"] | null>(null);
  const [alreadyAuthenticated, setAlreadyAuthenticated] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [memberTitle, setMemberTitle] = useState("");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [requiresPasskey, setRequiresPasskey] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    partnerFetch<Preview>(
      "/api/worship/invitations/preview",
      {
        method: "POST",
        body: JSON.stringify({ token }),
        signal: controller.signal,
      },
      {
        fallbackMessage: "This invitation is no longer available.",
        redirectForStepUp: false,
      },
    )
      .then((result) => {
        setPreview(result.invitation);
        setAlreadyAuthenticated(result.authenticated);
        setDisplayName(result.invitation.rosterDisplayName ?? "");
      })
      .catch((reason) => {
        if (reason?.name !== "AbortError") {
          setError(
            reason instanceof Error
              ? reason.message
              : "This invitation is no longer available.",
          );
        }
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [token]);

  function continueToWorship() {
    router.replace("/worship");
    router.refresh();
  }

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const accepted = await partnerFetch<{
        authenticated: boolean;
        requiresPasskey: boolean;
      }>(
        "/api/worship/invitations/accept",
        {
          method: "POST",
          body: JSON.stringify({ token, displayName, memberTitle }),
        },
        {
          fallbackMessage: "This invitation could not be accepted.",
          redirectForStepUp: false,
        },
      );
      let passkeyNeeded = accepted.requiresPasskey;
      if (!accepted.authenticated) {
        const setup = await partnerFetch<{ requiresPasskey?: boolean }>(
          "/api/partner/auth/pin/setup",
          {
            method: "POST",
            body: JSON.stringify({ username, pin, confirmPin }),
          },
          {
            fallbackMessage: "Your account PIN could not be saved.",
            redirectForStepUp: false,
          },
        );
        passkeyNeeded = Boolean(setup.requiresPasskey);
      }
      setRequiresPasskey(passkeyNeeded);
      setAccountCreated(true);
      if (accepted.authenticated && !passkeyNeeded) continueToWorship();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "This invitation could not be accepted.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function addPasskey() {
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/partner/auth/passkeys/enroll",
        { method: "POST" },
        {
          fallbackMessage: "Passkey setup could not start.",
          redirectForStepUp: false,
        },
      );
      const options = await partnerFetch<
        Parameters<typeof startRegistration>[0]["optionsJSON"] & {
          challenge: string;
        }
      >(
        "/api/partner/auth/passkeys/register/options",
        { method: "POST" },
        {
          fallbackMessage: "Passkey setup could not start.",
          redirectForStepUp: false,
        },
      );
      const credential = await startRegistration({ optionsJSON: options });
      await partnerFetch(
        "/api/partner/auth/passkeys/register/verify",
        {
          method: "POST",
          body: JSON.stringify({
            challenge: options.challenge,
            response: credential,
          }),
        },
        {
          fallbackMessage: "The passkey could not be added.",
          redirectForStepUp: false,
        },
      );
      continueToWorship();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Passkey setup did not finish.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto mt-20 flex max-w-md items-center justify-center gap-3 text-sm font-medium text-[#716b63]">
        <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
        Checking your Worship invitation…
      </div>
    );
  }

  if (accountCreated) {
    return (
      <div className="mx-auto max-w-lg py-8 sm:py-16">
        <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 text-center sm:p-9">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
            <Check className="size-6" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-3xl font-semibold">
            {requiresPasskey ? "One security step remains" : "Your account is ready"}
          </h1>
          <p className="mt-3 text-sm leading-6 text-[#716b63]">
            {requiresPasskey
              ? "Worship coordinators must add Face ID, fingerprint, or a device passkey before continuing."
              : "You can open the published Worship schedule now. A passkey is optional for members."}
          </p>
          {error ? (
            <p role="alert" className="mt-4 rounded-xl bg-[#fff1ee] p-3 text-sm text-[#862f22]">
              {error}
            </p>
          ) : null}
          <div className="mt-6 grid gap-3">
            {requiresPasskey ? (
              <button type="button" onClick={() => void addPasskey()} disabled={busy} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">
                {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <ScanFace className="size-4" aria-hidden="true" />}
                {busy ? "Adding passkey…" : "Add passkey and finish"}
              </button>
            ) : (
              <>
                <button type="button" onClick={continueToWorship} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white">
                  Open Worship schedule <ArrowRight className="size-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => void addPasskey()} disabled={busy} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold disabled:opacity-60">
                  <ScanFace className="size-4" aria-hidden="true" />
                  {busy ? "Adding passkey…" : "Add optional passkey"}
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-8 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        {preview ? (
          <>
            <div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
              <UserRoundPlus className="size-6" aria-hidden="true" />
            </div>
            <p className="mt-5 text-sm font-semibold text-[#9b472f]">Worship Duty invitation</p>
            <h1 className="mt-1 text-3xl font-semibold">Join {preview.departmentName}</h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">
              {preview.inviterName} invited you as a {preview.role}. This account will also open Preaching when that module is released.
            </p>
            <form onSubmit={accept} className="mt-7 space-y-4">
              <label className="block text-sm font-semibold">
                Your full name
                <input required autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={inputClass} />
              </label>
              <label className="block text-sm font-semibold">
                Title
                <select value={memberTitle} onChange={(event) => setMemberTitle(event.target.value)} className={inputClass}>
                  <option value="">Not selected</option>
                  <option value="pastor">Pastor</option>
                  <option value="elder">Elder</option>
                  <option value="missionary">Missionary</option>
                  <option value="deacon">Deacon</option>
                  <option value="brother">Brother</option>
                  <option value="sister">Sister</option>
                </select>
              </label>
              {!alreadyAuthenticated ? (
                <>
                  <label className="block text-sm font-semibold">
                    Choose username
                    <input required minLength={3} maxLength={30} pattern="[A-Za-z0-9._-]+" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className={inputClass} />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-semibold">
                      Choose six-digit PIN
                      <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className={inputClass} />
                    </label>
                    <label className="block text-sm font-semibold">
                      Confirm PIN
                      <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className={inputClass} />
                    </label>
                  </div>
                </>
              ) : null}
              {preview.requiresPasskey ? (
                <p className="flex gap-2 rounded-xl bg-[#f2eee9] p-3 text-xs leading-5 text-[#716b63]">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  Coordinators add a required passkey immediately after the PIN is saved.
                </p>
              ) : null}
              {error ? (
                <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]">
                  {error}
                </p>
              ) : null}
              <button disabled={busy || (!alreadyAuthenticated && (username.length < 3 || pin.length !== 6 || confirmPin.length !== 6))} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">
                {busy ? "Accepting invitation…" : alreadyAuthenticated ? "Add this department" : "Accept invitation and save PIN"}
                {!busy ? <Check className="size-4" aria-hidden="true" /> : null}
              </button>
            </form>
          </>
        ) : (
          <div className="text-center">
            <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
            <p role="alert" className="mt-3 text-sm leading-6 text-[#716b63]">
              {error || "Ask your department coordinator for a new link."}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
