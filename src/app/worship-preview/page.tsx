import type { Metadata } from "next";

import {
  type WorshipTimelineRole,
  type WorshipTimelineScreen,
  WorshipTimelineApp,
} from "@/components/worship/WorshipTimelineApp";
import { MemberWorshipDutyApp } from "@/components/worship/MemberWorshipDutyApp";
import {
  worshipPreviewSnapshot,
  worshipPreviewWorkspace,
} from "@/lib/worship/preview-fixture";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const roles: WorshipTimelineRole[] = ["coordinator", "member"];
const screens: WorshipTimelineScreen[] = [
  "schedule",
  "assign",
  "review",
  "published",
  "empty",
  "loading",
  "error",
  "success",
];

export const metadata: Metadata = {
  title: "Worship Duty implementation preview",
  robots: { index: false, follow: false },
};

export default async function WorshipPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    role?: string;
    screen?: string;
    live?: string;
    admin?: string;
    multi?: string;
    name?: string;
    support?: string;
  }>;
}) {
  await assertPreviewRouteAvailable();
  const query = await searchParams;
  const role = roles.includes(query.role as WorshipTimelineRole)
    ? (query.role as WorshipTimelineRole)
    : "coordinator";
  const screen = screens.includes(query.screen as WorshipTimelineScreen)
    ? (query.screen as WorshipTimelineScreen)
    : "schedule";
  const liveChrome = query.live === "1";
  const displayName = query.name?.trim().slice(0, 120) || "Alexis Reed";
  const baseSnapshot =
    query.admin === "1"
      ? {
          ...worshipPreviewSnapshot,
          capabilities: {
            ...worshipPreviewSnapshot.capabilities,
            accountRole: "admin" as const,
            canManageOrganization: true,
          },
        }
      : worshipPreviewSnapshot;
  const snapshot =
    query.multi === "1"
      ? {
          ...baseSnapshot,
          capabilities: {
            ...baseSnapshot.capabilities,
            departmentIds: [
              ...baseSnapshot.capabilities.departmentIds,
              "wdep_audio",
            ],
            coordinatedDepartmentIds: [
              ...baseSnapshot.capabilities.coordinatedDepartmentIds,
              "wdep_audio",
            ],
          },
          departments: [
            ...baseSnapshot.departments,
            {
              ...baseSnapshot.departments[0],
              id: "wdep_audio",
              name: "Audio and Video",
              slug: "audio-and-video",
              sortOrder: 2,
            },
          ],
        }
      : baseSnapshot;

  if (role === "member") {
    return (
      <MemberWorshipDutyApp
        snapshot={screen === "empty" ? { ...snapshot, services: [] } : snapshot}
        displayName={displayName}
        testMode
        songPlannerAvailable
        songAccess={{ canView: true, canEdit: true }}
        songLocalOnly
        supportPreviewOutcome={query.support === "error" ? "error" : "success"}
      />
    );
  }

  return (
    <WorshipTimelineApp
      snapshot={snapshot}
      displayName={displayName}
      preview={!liveChrome}
      initialRole={role}
      initialScreen={screen}
      initialWorkspace={worshipPreviewWorkspace}
      songPlannerAvailable
      songAccess={{ canView: true, canEdit: true }}
      songLocalOnly
    />
  );
}
