import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10 sm:py-16">
      <header><p className="text-sm font-semibold text-[#9b472f]">LV Zion</p><h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Privacy Notice</h1><p className="mt-2 text-sm text-[#716b63]">Shared app notice · last updated August 10, 2026</p></header>
      <section className="space-y-4 rounded-[24px] border border-[#ddd6ce] bg-white p-6 text-sm leading-7 text-[#514c46] sm:p-8">
        <p>The LV Zion app stores the minimum information needed to protect accounts, publish Worship duties, manage authorized schedules, and operate the modules currently offered to the congregation.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Visibility</h2>
        <p>Authorized Worship members can see published service assignments. Members can see their own Seen/Can serve responses, availability, change requests, alerts, calendar settings, and duty history. Coordinators receive only the departments they manage; administrators have organization-wide authority. Open assignment slots, private notes, accommodations, drafts, and management data do not appear in the member schedule.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Private scheduling details</h2>
        <p>Availability notes, accommodations, change-request notes, department scheduling details, calendar-feed secrets, and push subscriptions receive additional protection. Sensitive text is encrypted. An authorized coordinator must deliberately reveal it, and the audit records who viewed which record without copying the private text.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Alerts, calendar, and offline use</h2>
        <p>Lock-screen alerts are generic. Details stay inside the signed-in app. A private calendar feed includes only the service label, date/time, and the member’s own role; replacing or disabling it revokes the old secret. Feed secrets are hashed and excluded from logs, analytics, referrers, and ordinary account responses.</p>
        <p>If a member enables offline duties, the browser keeps only a bounded copy of that member’s next duties. It excludes team names, notes, resources, requests, accommodations, and coordinator data, and is cleared on sign-out.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Records and choices</h2>
        <p>The app records invitations, assignments, Seen/Can serve versions, availability, change-request workflow, publishing verification, calendar-secret changes, alert delivery, sensitive-detail access, and administrator actions for safety and accountability. Members can turn alert categories, reminder timing, calendar access, and offline storage off separately.</p>
        <p>Worship usage reporting contains daily aggregate opens, unique signed-in users, confirmations, calendar setups, and change requests for one year. Day-scoped server-keyed visitor tokens are deleted after the Las Vegas day closes; the dashboard has no member drill-down.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Support reports</h2>
        <p>Worship scheduling and app reports go to administrators and relevant department coordinators. Account, privacy, and security reports go only to administrators. Optional reply details are protected and are not shown in notification previews.</p>
        <h2 className="text-lg font-semibold text-[#2c3440]">Providers</h2>
        <p>Supabase hosts protected application data and scheduled delivery work, Vercel runs the application, Google Sheets holds the canonical Worship schedule, and browser push/calendar applications deliver member-enabled features. Provider access is limited to the service each performs.</p>
      </section>
      <Link href="/" className="inline-flex min-h-11 items-center rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-semibold">Back to LV Zion</Link>
    </main>
  );
}
