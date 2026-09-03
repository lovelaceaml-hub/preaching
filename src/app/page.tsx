import { cookies } from "next/headers";

import { LvZionMemberHome } from "@/components/LvZionMemberHome";
import { MemberActivityFacadeView, MemberModuleAccessFacadeView } from "@/components/MemberActivityPanel";
import {
  buildMemberHomeModel,
  isMemberHomeFixtureAllowed,
  memberHomeFixtureState,
  type MemberHomeActor,
} from "@/lib/lv-zion-member-home";
import { validatedMemberView } from "@/lib/partner/navigation";
import {
  DEFAULT_MODULE_CATALOG,
  deriveModuleAccessDecisions,
  type ModuleCatalogEntry,
} from "@/lib/module-access";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import {
  actorFromSessionToken,
  loadMemberHomeCatalog,
} from "@/lib/partner/service";
import { isPublicDemoMode } from "@/lib/public-demo";
import { isStudyRoomsEnabled } from "@/lib/rooms/flags";

export const dynamic = "force-dynamic";

// Backstop only. Every database call carries its own client-side deadline.
export const maxDuration = 60;

type HomeSearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function fixtureCatalog(kind: string): readonly ModuleCatalogEntry[] {
  if (kind === "archived") {
    return DEFAULT_MODULE_CATALOG.map((entry) =>
      entry.key === "rooms" ? { ...entry, status: "archived" as const } : entry);
  }
  if (kind === "unavailable") return [];
  if (kind === "denied") return DEFAULT_MODULE_CATALOG;
  return DEFAULT_MODULE_CATALOG;
}

function fixtureActor(
  kind: string | undefined,
  catalog: readonly ModuleCatalogEntry[],
): MemberHomeActor | null {
  if (kind === "signed-out") return null;
  const isAdmin = kind === "admin";
  const granted = kind !== "account-only" && kind !== "denied";
  return {
    user: {
      id: "usr_lv_zion_fixture",
      displayName: "Avery Sample",
      username: "avery-sample",
      memberTitle: null,
      language: "en",
      active: true,
    },
    isAppAdmin: isAdmin,
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin: isAdmin,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: granted ? ["worship", "rooms"] : [],
      activeDeniedModules: kind === "denied" ? ["worship"] : [],
      catalog: catalog.length > 0 ? catalog : DEFAULT_MODULE_CATALOG,
    }),
  };
}

function testFixtureModel(
  searchParams: Record<string, string | string[] | undefined>,
): ReturnType<typeof buildMemberHomeModel> | null {
  if (!isMemberHomeFixtureAllowed(process.env)) return null;
  const fixture = firstParam(searchParams.fixture);
  if (!fixture || !["member", "admin", "account-only", "signed-out", "archived", "denied", "unavailable"].includes(fixture)) {
    return null;
  }
  const state = memberHomeFixtureState(firstParam(searchParams.state)) ?? "ready";
  const catalog = fixtureCatalog(fixture);
  const actor = fixtureActor(fixture, catalog);
  return buildMemberHomeModel({
    actor,
    authenticated: actor !== null,
    catalog,
    publicDemo: false,
    state,
    studyRoomsEnabled: isStudyRoomsEnabled(),
  });
}

export default async function HomePage({
  searchParams,
}: {
  searchParams?: HomeSearchParams;
}) {
  const params = searchParams ? await searchParams : {};
  const view = validatedMemberView(firstParam(params.view) ?? null);

  if (view === "module-access") {
    return <MemberModuleAccessFacadeView backHref="/" />;
  }
  if (view === "activity") {
    return <MemberActivityFacadeView backHref="/" />;
  }

  const cookieStore = await cookies();
  const supportToken = cookieStore.get("__Host-lvzion-support-token")?.value;
  const isSupportMode = Boolean(supportToken) || firstParam(params.supportMode) === "true";

  const fixture = testFixtureModel(params);
  if (fixture) return <LvZionMemberHome model={fixture} supportMode={isSupportMode} />;

  const publicDemo = isPublicDemoMode();
  const studyRoomsEnabled = isStudyRoomsEnabled();
  if (publicDemo) {
    return (
      <LvZionMemberHome
        model={buildMemberHomeModel({ publicDemo: true, studyRoomsEnabled })}
        publicDemo
        supportMode={isSupportMode}
      />
    );
  }

  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  let actor = null;
  let state: ReturnType<typeof buildMemberHomeModel>["state"] = "ready";
  let catalog: readonly ModuleCatalogEntry[] = DEFAULT_MODULE_CATALOG;

  try {
    actor = await actorFromSessionToken(token);
  } catch {
    // A session or database failure must remain an error state. It must not
    // turn a member into a signed-out signup prompt.
    state = "error";
    catalog = [];
  }

  if (state === "ready") {
    try {
      catalog = await loadMemberHomeCatalog();
    } catch {
      state = "error";
      catalog = [];
    }
  }

  return (
    <LvZionMemberHome
      model={buildMemberHomeModel({
        actor,
        authenticated: Boolean(token) && state === "error" ? true : undefined,
        catalog,
        state,
        studyRoomsEnabled,
      })}
      supportMode={isSupportMode}
    />
  );
}
