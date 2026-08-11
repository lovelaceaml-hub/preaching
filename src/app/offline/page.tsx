import { RefreshCw, WifiOff } from "lucide-react";

import { WorshipOfflineDuties } from "@/components/worship/WorshipOfflineDuties";

export const metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f1eb] px-5 py-12 text-[#27343d]">
      <section className="w-full max-w-lg rounded-3xl border border-[#d7d0c5] bg-[#fffdf9] p-7 text-center sm:p-10">
        <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#ebe3d8] text-[#7f3929]">
          <WifiOff className="size-6" aria-hidden="true" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold tracking-[-0.025em]">
          You’re offline
        </h1>
        <p className="mt-3 text-sm leading-6 text-[#656b66]">
          If you enabled offline duties, your bounded personal snapshot appears
          below. Reconnect, then reload LV Zion for the current schedule.
        </p>
        <a
          href="/worship"
          className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#27343d] px-4 py-2.5 text-sm font-semibold text-white"
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          Reload after reconnecting
        </a>
        <WorshipOfflineDuties />
      </section>
    </main>
  );
}
