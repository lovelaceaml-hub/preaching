import Link from "next/link";

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10 sm:py-16">
      <header><p className="text-sm font-semibold text-[#9b472f]">Preaching Companion</p><h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Text Reminder Terms</h1><p className="mt-2 text-sm text-[#716b63]">Pilot terms · last updated July 29, 2026</p></header>
      <section className="space-y-4 rounded-[24px] border border-[#ddd6ce] bg-white p-6 text-sm leading-7 text-[#514c46] sm:p-8">
        <p>Text reminders are optional. By verifying your phone and enabling reminders, you consent to automated operational messages about weekly availability, published assignments, confirmations, and assignment changes.</p>
        <p>Message frequency varies with your schedule. Message and data rates may apply. Consent is not a condition of membership or participation.</p>
        <p>Reply <strong>STOP</strong> to opt out. You may also turn reminders off or delete your phone from your profile. Reply <strong>HELP</strong> for assistance instructions. Quiet hours are enforced from 8 PM to 8 AM in America/Los_Angeles except where carrier handling controls delivery.</p>
        <p>Text messages are a convenience, not the authoritative schedule. The published schedule inside Preaching Companion remains the source of truth. Delivery can be delayed or fail because of carrier or provider conditions.</p>
      </section>
      <Link href="/partner/me" className="inline-flex min-h-11 items-center rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-semibold">Back to your profile</Link>
    </main>
  );
}
