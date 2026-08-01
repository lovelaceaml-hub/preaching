import type { Metadata } from "next";
import { PublicWorshipSchedule } from "@/components/PublicFirebaseSchedules";
import { getPublicWorshipSchedule } from "@/lib/firebase-public-schedules";

export const metadata: Metadata = {
  title: "Worship Duty — Live Schedule",
  description: "The live published LV Zion Worship Duty schedule.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function WorshipDemoPage() {
  return <PublicWorshipSchedule services={await getPublicWorshipSchedule()} />;
}
