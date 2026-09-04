import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import {
  type WorshipDepartmentWorkspace,
} from "@/components/worship/WorshipTimelineApp";
import { SignedInWorshipDutyApp } from "@/components/worship/SignedInWorshipDutyApp";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { getWorshipSnapshot } from "@/lib/worship/db";
import {
  isSongPlannerEnabled,
  isWorshipAuthoringEnabled,
  isWorshipDisabled,
} from "@/lib/worship/flags";
import { getWorshipDepartmentWorkspace } from "@/lib/worship/service";
import { lasVegasDate } from "@/lib/worship/service-calendar";
import { isSongPlannerAvailable, resolveSongPlannerAccess } from "@/lib/worship/songs";
import { WorshipDataError } from "@/lib/worship/types";
import type { WorshipAppSnapshot } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

// Backstop only. Every database call carries its own client-side deadline
// (src/lib/db/connection.ts), so a render should never come near this — but the
// platform default is 300 seconds, which is a long time to hold a member.
export const maxDuration = 60;

/**
 * Never index Worship Duty. It is a member's own duty timeline, not something a
 * search engine should hold a copy of. The lobby TV routes carry the same robots
 * directive.
 */
export const metadata = {
  robots: { index: false, follow: false },
};

function worshipAccountDenied() {
  return (
    <div className="mx-auto max-w-lg px-5 py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 text-center sm:p-9">
        <h1 className="text-2xl font-semibold">Worship Duty</h1>
        <p className="mt-3 text-sm leading-6 text-[#716b63]">
          Worship Duty isn&apos;t on your account yet. Ask your coordinator to
          add you.
        </p>
      </section>
    </div>
  );
}

function unavailableSnapshot(userId: string): WorshipAppSnapshot {
  return {
    capabilities: {
      userId,
      accountRole: "member",
      departmentIds: [],
      coordinatedDepartmentIds: [],
      canViewPublishedSchedule: true,
      canManageOrganization: false,
    },
    departments: [],
    dutyRoles: [],
    services: [],
    rosterConfirmations: [],
    ownRosterEntries: [],
    unavailabilityOverrideOptions: [],
  };
}

export default async function WorshipPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; view?: string; department?: string }>;
}) {
  if (isWorshipDisabled()) notFound();
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  if (!actor) redirect("/signin?returnTo=/worship");
  if (!actor.modules.worship) return worshipAccountDenied();

  let unavailable = false;
  let workspaceUnavailable = false;
  let snapshot: WorshipAppSnapshot;
  let workspace: WorshipDepartmentWorkspace | null = null;
  try {
    const today = lasVegasDate(new Date());
    const shiftDate = (days: number) =>
      new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
    snapshot = await getWorshipSnapshot(actor.user.id, {
      fromDate: shiftDate(-365),
      throughDate: shiftDate(400),
    });
  } catch (error) {
    if (error instanceof WorshipDataError && error.code === "forbidden") {
      return worshipAccountDenied();
    }
    unavailable = true;
    snapshot = unavailableSnapshot(actor.user.id);
  }

  const query = await searchParams;
  const requestedDepartment = query.department;
  const allowedRequestedDepartment = requestedDepartment && (
    snapshot.capabilities.canManageOrganization ||
    snapshot.capabilities.coordinatedDepartmentIds.includes(requestedDepartment)
  ) ? requestedDepartment : undefined;
  const departmentId =
    allowedRequestedDepartment ?? snapshot.capabilities.coordinatedDepartmentIds[0] ??
    (snapshot.capabilities.canManageOrganization
      ? snapshot.departments[0]?.id
      : undefined);
  if (departmentId) {
    try {
      workspace = (await getWorshipDepartmentWorkspace(
        actor,
        departmentId,
      )) as WorshipDepartmentWorkspace;
    } catch {
      workspaceUnavailable = true;
    }
  }

  // Sequential, never Promise.all: the Postgres pool is max: 1 and the whole
  // page is already one request's worth of round trips.
  const songPlannerAvailable = isSongPlannerEnabled()
    ? await isSongPlannerAvailable()
    : false;
  const songAccess = songPlannerAvailable
    ? await resolveSongPlannerAccess(actor)
    : null;

  return (
    <SignedInWorshipDutyApp
      snapshot={snapshot}
      displayName={actor.user.displayName}
      sharedChrome={false}
      unavailable={unavailable}
      workspaceUnavailable={workspaceUnavailable}
      initialWorkspace={workspace}
      songPlannerAvailable={songPlannerAvailable}
      songAccess={songAccess ? { canView: songAccess.canView, canEdit: songAccess.canEdit, canAdminister: songAccess.canAdminister } : undefined}
      connected={query.connected === "1"}
      manage={query.view === "manage"}
      initialReadinessOpen={!query.department}
      authoringEnabled={isWorshipAuthoringEnabled()}
    />
  );
}
