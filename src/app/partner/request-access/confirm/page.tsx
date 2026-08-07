"use client";

import { CheckCircle2, LoaderCircle, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";

/**
 * Where the confirmation email lands.
 *
 * The token arrives in the URL *fragment*, which browsers never send to a
 * server — so it cannot reach the hosting platform's request log, a proxy log,
 * or a Referer header. It is read here in the browser and sent only in a POST
 * body. (Section 3's reviewer found the same token sitting in a URL path.)
 *
 * Unlike a sign-in link, confirming is not a credential — it only says "yes,
 * this mailbox is mine". So it is spent on load rather than behind a button:
 * there is nothing here a mail scanner could burn that matters.
 */
export default function ConfirmAccessRequestPage() {
  const token = useRef("");
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [departmentName, setDepartmentName] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    token.current = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    // Remove it from the address bar so a shoulder, a screenshot, or a shared
    // tab does not carry it onward.
    window.history.replaceState(null, "", window.location.pathname);
    partnerFetch<{ confirmed: true; departmentName: string | null }>(
      "/api/partner/access-requests/confirm",
      { method: "POST", body: JSON.stringify({ token: token.current }) },
      {
        fallbackMessage: "This confirmation link is no longer usable.",
        redirectForStepUp: false,
      },
    )
      .then((result) => {
        setDepartmentName(result.departmentName);
        setState("done");
      })
      .catch((reason) => {
        setError(
          reason instanceof Error
            ? reason.message
            : "This confirmation link is no longer usable.",
        );
        setState("failed");
      });
  }, []);

  return (
    <div className="mx-auto max-w-lg py-10 sm:py-20">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]">
          {state === "done" ? (
            <CheckCircle2 className="size-6" aria-hidden="true" />
          ) : (
            <MailCheck className="size-6" aria-hidden="true" />
          )}
        </div>

        {state === "working" ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-[#716b63]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Confirming your address…
          </p>
        ) : null}

        {state === "done" ? (
          <>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
              Address confirmed
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">
              Your request is now with{" "}
              {departmentName
                ? `the ${departmentName} coordinator`
                : "an LV Zion administrator"}
              . When they approve it, your sign-in link arrives at this same
              address. Nothing more to do.
            </p>
            <Link
              href="/"
              className="mt-7 flex min-h-12 w-full items-center justify-center rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46]"
            >
              Back to LV Zion
            </Link>
          </>
        ) : null}

        {state === "failed" ? (
          <>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
              That link did not work
            </h1>
            <p
              role="alert"
              className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
            >
              {error}
            </p>
            <Link
              href="/partner/request-access"
              className="mt-6 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#9b472f] px-4 font-semibold text-white"
            >
              Ask again
            </Link>
            <Link
              href="/partner/access"
              className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46]"
            >
              I already have an account
            </Link>
          </>
        ) : null}
      </section>
    </div>
  );
}
