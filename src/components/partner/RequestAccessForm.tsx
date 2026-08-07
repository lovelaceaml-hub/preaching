"use client";

import { ArrowRight, CheckCircle2, LoaderCircle, MailCheck, UserRoundPlus } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export function RequestAccessForm({
  departments,
}: {
  departments: Array<{ id: string; name: string }>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [acknowledgement, setAcknowledgement] = useState("");
  const [error, setError] = useState("");

  /**
   * The reply is one constant sentence whatever happened on the server — the
   * address may belong to an administrator, to nobody, or to a request already
   * waiting, and this screen cannot tell them apart. That is deliberate: it is
   * open to the internet, and any variation would make it a way to test whether
   * somebody is an LV Zion member.
   */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await partnerFetch<{ message: string }>(
        "/api/partner/access-requests",
        {
          method: "POST",
          body: JSON.stringify({
            name,
            email,
            departmentId: departmentId || null,
            note,
          }),
        },
        {
          fallbackMessage: "We could not send that request.",
          redirectForStepUp: false,
        },
      );
      setAcknowledgement(result.message);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "We could not send that request.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (acknowledgement) {
    return (
      <div className="mx-auto max-w-lg py-10 sm:py-20">
        <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
          <div className="grid size-12 place-items-center rounded-2xl bg-[#e4efea] text-[#347e72]">
            <MailCheck className="size-6" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
            Check your email
          </h1>
          <p role="status" className="mt-3 text-sm leading-6 text-[#716b63]">
            {acknowledgement}
          </p>
          <p className="mt-4 text-sm leading-6 text-[#716b63]">
            Once you confirm, your department coordinator sees the request and
            decides. You will get a second email when your account is ready.
          </p>
          <Link
            href="/"
            className="mt-7 flex min-h-12 w-full items-center justify-center rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46]"
          >
            Back to LV Zion
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 py-4 lg:grid-cols-[1fr_420px] lg:items-start lg:py-12">
      <Link
        href="/"
        className="text-sm font-semibold text-[#7f3929] underline underline-offset-4 lg:col-span-2"
      >
        Back to LV Zion
      </Link>

      <section className="rounded-[28px] bg-[#303941] p-7 text-white sm:p-10">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#f0d9ce]">
          <UserRoundPlus className="size-4" aria-hidden="true" />
          New to LV Zion
        </span>
        <h1 className="mt-8 max-w-lg text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">
          Ask for your account.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-[#dce0e1]">
          Tell us who you are and where you serve. We email you to confirm the
          address, then your department coordinator sets you up.
        </p>
        <ol className="mt-10 grid gap-3 text-sm text-[#e7e9e9]">
          <li className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <strong className="mb-1 block text-white">1. You ask</strong>
            Your name, your email, and which group you serve in.
          </li>
          <li className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <strong className="mb-1 block text-white">2. You confirm</strong>
            Open the email we send, so we know the address is really yours.
          </li>
          <li className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <strong className="mb-1 block text-white">3. Your coordinator decides</strong>
            When they approve, your sign-in link arrives at the same address.
          </li>
        </ol>
      </section>

      <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-8">
        <h2 className="text-2xl font-semibold tracking-[-0.02em]">Request access</h2>
        <p className="mt-2 text-sm leading-6 text-[#716b63]">
          This is for members of LV Zion. Nothing here creates an account on its
          own — a coordinator always decides.
        </p>

        {error ? (
          <p
            role="alert"
            className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
          >
            {error}
          </p>
        ) : null}

        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold">
            Your full name
            <input
              required
              minLength={2}
              maxLength={80}
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={inputClass}
              placeholder="The name your church knows you by"
            />
          </label>

          <label className="block text-sm font-semibold">
            Email address
            <input
              required
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClass}
              placeholder="you@example.com"
            />
          </label>

          <label className="block text-sm font-semibold">
            Where do you serve?
            <select
              value={departmentId}
              onChange={(event) => setDepartmentId(event.target.value)}
              className={inputClass}
            >
              <option value="">I&rsquo;m not sure</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-semibold">
            Anything your coordinator should know
            <textarea
              maxLength={400}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className={`${inputClass} py-3`}
              placeholder="Optional — for example, the name you are listed under."
            />
          </label>

          <button
            disabled={submitting}
            aria-busy={submitting}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60"
          >
            {submitting ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : null}
            {submitting ? "Sending…" : "Send my request"}
            {submitting ? null : <ArrowRight className="size-4" aria-hidden="true" />}
          </button>

          <p className="text-xs leading-5 text-[#817a70]">
            We use your address to confirm the request and to send your sign-in
            link. It is stored encrypted and is never shown to anyone but you.
          </p>
        </form>

        <div className="mt-7 border-t border-[#e2dcd5] pt-6">
          <p className="flex items-start gap-2 text-sm leading-6 text-[#716b63]">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#347e72]" aria-hidden="true" />
            Already have an LV Zion account?{" "}
            <Link
              href="/partner/access"
              className="font-semibold text-[#7f3929] underline underline-offset-4"
            >
              Sign in instead
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
