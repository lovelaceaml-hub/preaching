import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10 sm:py-16">
      <header><p className="text-sm font-semibold text-[#9b472f]">Preaching Companion</p><h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Privacy Notice</h1><p className="mt-2 text-sm text-[#716b63]">Pilot notice · last updated July 29, 2026</p></header>
      <section className="space-y-4 rounded-[24px] border border-[#ddd6ce] bg-white p-6 text-sm leading-7 text-[#514c46] sm:p-8">
        <p>Preaching Companion stores the minimum information needed to schedule preaching, record shared assignment results, care for private contacts, plan follow-ups and Bible studies, and protect accounts.</p>
        <p>Contact names, phone numbers, meeting details, and free-text notes are encrypted. They are visible only to the contact owner, named partners, or the owner’s current group when the owner deliberately enables group sharing. Leadership and administrator roles do not automatically reveal private contact details.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Visibility</h2>
        <p>Members can see active names, groups, and published Male Young Adults schedules. Units, leadership roles, availability, phone numbers, and every other age group remain private according to role scope.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Optional phone numbers</h2>
        <p>A phone number is collected only when you choose text reminders and verify ownership. It is normalized, lookup-hashed, and separately encrypted. Leaders, administrators, partners, and support screens cannot reveal it. The sending service decrypts it transiently only for delivery through Twilio.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Records and choices</h2>
        <p>The app records invitation, availability, scheduling, location, confirmation, recovery, consent, and reminder-delivery events for safety and accountability. You can replace or delete your phone, turn reminders off, or reply STOP. Removing a phone ends future texting without deleting required scheduling or audit history.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Providers</h2>
        <p>Supabase hosts protected application data, Vercel runs the application, and Twilio verifies phones and delivers optional text reminders. Provider access is limited to the service they perform.</p>
      </section>
      <Link href="/partner/me" className="inline-flex min-h-11 items-center rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-semibold">Back to your profile</Link>
    </main>
  );
}
