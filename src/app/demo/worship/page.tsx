import type { Metadata } from "next";
import { WorshipTimelineApp } from "@/components/worship/WorshipTimelineApp";
import { worshipPreviewSnapshot, worshipPreviewWorkspace } from "@/lib/worship/preview-fixture";

export const metadata: Metadata = {
  title: "Worship Duty — Public Demo",
  description: "A sample-data-only demonstration of LV Zion Worship Duty.",
  robots: { index: false, follow: false },
};

export default function WorshipDemoPage() {
  return (
    <WorshipTimelineApp
      snapshot={worshipPreviewSnapshot}
      displayName="Alexis Reed"
      preview
      publicDemo
      initialRole="member"
      initialWorkspace={worshipPreviewWorkspace}
    />
  );
}
