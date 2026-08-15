import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { NextRequest } from "next/server";
import { notFound, redirect } from "next/navigation";

import { SignedInWorshipDutyApp } from "@/components/worship/SignedInWorshipDutyApp";
import type { WorshipDepartmentWorkspace } from "@/components/worship/WorshipTimelineApp";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { privatePilotActorForRequest } from "@/lib/partner/private-pilot";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";
import { getWorshipSnapshot } from "@/lib/worship/db";
import {
  worshipPreviewSnapshot,
  worshipPreviewWorkspace,
} from "@/lib/worship/preview-fixture";
import { applyWorshipPreviewPersona } from "@/lib/worship/preview-persona";
import { getWorshipDepartmentWorkspace } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Worship Duty — Test mode",
  description: "Authenticated non-production preview of Worship Duty.",
  robots: { index: false, follow: false },
};

export default async function WorshipTestPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; persona?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  let actor = await actorFromSessionToken(token).catch(() => null);
  if (!actor) {
    const requestHeaders = await headers();
    const host = requestHeaders.get("host") ?? "127.0.0.1";
    const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
    const localRequest = new NextRequest(`${protocol}://${host}/worship-test`, {
      headers: requestHeaders,
    });
    // This helper is fail-closed unless the request is loopback, SQLite is in
    // use, the explicit private-pilot switch is on, and Vercel is absent. It
    // gives Anthony a local preview identity without copying production
    // credentials or accepting a real LV Zion password on the Mac.
    actor = await privatePilotActorForRequest(localRequest).catch(() => null);
  }
  if (!actor) redirect("/signin?returnTo=/worship-test");
  if (!actor.modules.worship) notFound();
  const query = await searchParams;

  // Real schedule data is read once on the server. The client receives no
  // production mutation path while testMode/preview is active.
  const realSnapshot = await getWorshipSnapshot(actor.user.id).catch(() => null);
  const baseSnapshot =
    realSnapshot && realSnapshot.services.length > 0
      ? realSnapshot
      : {
          ...worshipPreviewSnapshot,
          capabilities: {
            ...worshipPreviewSnapshot.capabilities,
            userId: actor.user.id,
            accountRole: actor.isAppAdmin ? ("admin" as const) : ("member" as const),
            coordinatedDepartmentIds: [],
            canManageOrganization: actor.isAppAdmin,
          },
        };
  const previewPersona = applyWorshipPreviewPersona(baseSnapshot, query.persona);
  const snapshot = previewPersona.snapshot;

  const departmentId =
    snapshot.capabilities.coordinatedDepartmentIds[0] ??
    (snapshot.capabilities.canManageOrganization
      ? snapshot.departments[0]?.id
      : undefined);
  let workspace: WorshipDepartmentWorkspace | null = null;
  if (departmentId && realSnapshot) {
    // Sequential after getWorshipSnapshot: the server pool is max: 1.
    workspace = (await getWorshipDepartmentWorkspace(actor, departmentId).catch(
      () => null,
    )) as WorshipDepartmentWorkspace | null;
  }
  if (!workspace && snapshot.capabilities.coordinatedDepartmentIds.length) {
    workspace = worshipPreviewWorkspace;
  }

  return (
    <SignedInWorshipDutyApp
      snapshot={snapshot}
      displayName={actor.user.displayName}
      initialWorkspace={workspace}
      initialRole={
        snapshot.capabilities.coordinatedDepartmentIds.length ||
        snapshot.capabilities.canManageOrganization
          ? "coordinator"
          : "member"
      }
      preview
      testMode
      songPlannerAvailable={true}
      songAccess={previewPersona.songAccess}
      songLocalOnly={true}
      manage={query.view === "manage"}
      testPersona={previewPersona.persona}
    />
  );
}
