import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import {
  type WorshipDepartmentWorkspace,
  WorshipTimelineApp,
} from "@/components/worship/WorshipTimelineApp";
import { WorshipPublicSchedule } from "@/components/worship/WorshipPublicSchedule";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { getPublicWorshipSchedule, getWorshipSnapshot } from "@/lib/worship/db";
import {
  isSongPlannerEnabled,
  isTemporaryPublicWorshipAccessEnabled,
  isWorshipDisabled,
} from "@/lib/worship/flags";
import { getWorshipDepartmentWorkspace } from "@/lib/worship/service";
import { isSongPlannerAvailable } from "@/lib/worship/songs";
import {
  TEMPORARY_WORSHIP_ADMIN_COOKIE,
  hasTemporaryAdminPin,
  resolveWorshipActorWithTemporaryAccess,
  temporaryWorshipAdminActorFromCookie,
} from "@/lib/worship/temporary-public-access";
import type { WorshipAppSnapshot } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

/**
 * Never index Worship Duty. Signed in, it is a member's own duty timeline;
 * signed out, while `WORSHIP_TEMPORARY_PUBLIC_ACCESS` is on, it is the church's
 * published schedule with shortened member names. Neither is something a search
 * engine should hold a copy of, and until Section 10 nothing said so — the
 * lobby TV routes both carry `robots: { index: false }` and this one did not.
 */
export const metadata = {
  robots: { index: false, follow: false },
};

function unavailableSnapshot(userId: string): WorshipAppSnapshot {
  return {
    capabilities: {
      userId,
      accountRole: "member",
      departmentIds: [],
      coordinatedDepartmentIds: [],
      canViewPublishedSchedule: true,
      canManageOrganization: false,
      privilegedPasskeySatisfied: false,
    },
    departments: [],
    dutyRoles: [],
    services: [],
    rosterConfirmations: [],
    ownRosterEntries: [],
    unavailabilityOverrideOptions: [],
  };
}

export default async function WorshipPage() {
  if (isWorshipDisabled()) notFound();
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await resolveWorshipActorWithTemporaryAccess(
    () => temporaryWorshipAdminActorFromCookie(
      cookieStore.get(TEMPORARY_WORSHIP_ADMIN_COOKIE)?.value,
    ).catch(() => null),
    () => actorFromSessionToken(token).catch(() => null),
  );
  if (!actor) {
    if (isTemporaryPublicWorshipAccessEnabled()) {
      let services: Awaited<ReturnType<typeof getPublicWorshipSchedule>> = [];
      let unavailable = false;
      try {
        services = await getPublicWorshipSchedule();
      } catch {
        unavailable = true;
      }
      return (
        <WorshipPublicSchedule
          services={services}
          unavailable={unavailable}
          adminAccessAvailable={hasTemporaryAdminPin()}
        />
      );
    }
    redirect("/partner/access?returnTo=/worship");
  }

  let unavailable = false;
  let workspaceUnavailable = false;
  let snapshot: WorshipAppSnapshot;
  let workspace: WorshipDepartmentWorkspace | null = null;
  try {
    snapshot = await getWorshipSnapshot(actor.user.id);
  } catch {
    unavailable = true;
    snapshot = unavailableSnapshot(actor.user.id);
  }

  const departmentId =
    snapshot.capabilities.coordinatedDepartmentIds[0] ??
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

  return (
    <WorshipTimelineApp
      snapshot={snapshot}
      displayName={actor.user.displayName}
      unavailable={unavailable}
      workspaceUnavailable={workspaceUnavailable}
      initialWorkspace={workspace}
      temporaryAdmin={actor.temporaryWorshipAdmin === true}
      songPlannerAvailable={
        songPlannerAvailable && actor.temporaryWorshipAdmin !== true
      }
    />
  );
}
