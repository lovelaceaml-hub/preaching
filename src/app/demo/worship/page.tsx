import type { Metadata } from "next";
import { PublicWorshipScheduleApp } from "@/components/worship/PublicWorshipScheduleApp";
import { getPublicWorshipSchedule } from "@/lib/firebase-public-schedules";
import { worshipTimelineSnapshot } from "@/lib/public-schedule-adapters";

export const metadata: Metadata = {
  title: "Worship Duty — Live Schedule",
  description: "The live published LV Zion Worship Duty schedule.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function WorshipDemoPage() {
  const services = await getPublicWorshipSchedule();
  return (
    <PublicWorshipScheduleApp
      snapshot={worshipTimelineSnapshot(services ?? [])}
      displayName="Public schedule"
      unavailable={services === null}
    />
  );
}
