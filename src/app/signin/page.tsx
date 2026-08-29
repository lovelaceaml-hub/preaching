import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";

import { SignInForm } from "@/components/auth/SignInForm";
import { AuthFormFallback } from "@/components/auth/AuthFormFallback";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { safePartnerReturnTo } from "@/lib/partner/navigation";
import { actorFromSessionToken } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to LV Zion with your username or email and password.",
  robots: { index: false, follow: false },
};

/**
 * The sign-in page is a SERVER page for two reasons. Somebody already signed
 * in never sees a sign-in form — they bounce straight to where they were
 * going. And the client form hangs below a Suspense boundary, so the
 * prerendered HTML always contains the form markup: the old /partner/access
 * was one bare client page whose useSearchParams bailed the whole page to
 * client rendering, which is how a dead cached chunk could leave members
 * staring at a spinner with no form at all.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requestedReturnTo =
    typeof params.returnTo === "string" ? params.returnTo : null;
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  if (actor) redirect(safePartnerReturnTo(requestedReturnTo));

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
      <Suspense fallback={<AuthFormFallback title="Sign in" />}>
        <SignInForm />
      </Suspense>
    </main>
  );
}
