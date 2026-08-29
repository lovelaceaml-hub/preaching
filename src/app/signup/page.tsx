import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";

import { AuthFormFallback } from "@/components/auth/AuthFormFallback";
import { SignUpForm } from "@/components/auth/SignUpForm";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create an account",
  description: "Create an LV Zion account with your email, a username, and a password.",
  robots: { index: false, follow: false },
};

/**
 * Open sign-up (2026-08-07). This path used to be the legacy Prime Time
 * preaching sign-up wizard, dead behind the LEGACY_PRIME_TIME_ENABLED redirect
 * since the go-live flip; the LV Zion account form replaces it outright.
 *
 * Same construction as /signin: a server page that bounces the already
 * signed-in, with the client form under Suspense so the prerendered HTML is
 * never an empty shell.
 */
export default async function SignUpPage() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  if (actor) redirect("/");

  // This scoped system-first stack is intentional for the approved Mac fidelity runner; Instrument Sans remains the fallback.
  return (
    <main
      id="main-content"
      className="min-h-screen bg-[#f4f1eb] text-[#27343d]"
      style={{ fontFamily: "system-ui, var(--font-instrument-sans), sans-serif", lineHeight: 1.45 }}
    >
      <div className="mx-auto max-w-lg px-5 pt-6 sm:px-8 sm:pt-8">
        <Link
          href="/"
          className="text-lg font-semibold tracking-[-0.02em] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#7f3929]"
        >
          LV Zion
        </Link>
      </div>
      <Suspense fallback={<AuthFormFallback title="Create your account" />}>
        <SignUpForm />
      </Suspense>
    </main>
  );
}
