"use client";

import {
  CalendarDays,
  ChevronDown,
  CircleUserRound,
  ClipboardCheck,
  ContactRound,
  LoaderCircle,
  MapPin,
  Settings2,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import {
  canonicalSessionReturnPath,
  isPartnerPublicPath,
  signInPathFor,
} from "@/lib/partner/navigation";
import { useSupportSession } from "@/components/AppFrame";
import { SupportButton } from "./SupportButton";
import { SupportModeActiveBanner } from "./manage/SupportModePanel";
import { exitSupportModeSession, fetchSupportSessionContext, type SupportSessionContextDto } from "@/lib/partner/support-mode-client";

type SessionSummary = {
  user: { displayName: string; compactDisplayName?: string; username?: string | null; memberTitle?: "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister" | null };
  scopes: {
    isAppAdmin: boolean;
    managedGroupIds: string[];
    managedUnitIds: string[];
    companionEnabled?: boolean;
    privatePilotAutoAdmin?: boolean;
  };
};

const TITLE_LABELS = { pastor: "P.", elder: "E.", missionary: "M.", deacon: "D.", brother: "B.", sister: "S." };

const mainItems = [
  { href: "/partner", label: "Today", icon: ClipboardCheck },
  { href: "/partner/schedule", label: "Schedule", icon: CalendarDays },
  { href: "/partner/contacts", label: "Contacts", icon: ContactRound },
  { href: "/partner/places", label: "Places", icon: MapPin },
  { href: "/me", label: "Account", icon: CircleUserRound },
] as const;

function isSessionSummary(value: unknown): value is SessionSummary {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SessionSummary>;
  return Boolean(
    candidate.user &&
      typeof candidate.user.displayName === "string" &&
      candidate.scopes &&
      typeof candidate.scopes.isAppAdmin === "boolean" &&
      Array.isArray(candidate.scopes.managedGroupIds) &&
      Array.isArray(candidate.scopes.managedUnitIds),
  );
}

function PrivateSessionFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[var(--pp-canvas)] px-5">
      <a
        href="#main-content"
        className="fixed left-3 top-3 z-[100] -translate-y-24 rounded-xl bg-[var(--pp-accent-deep)] px-4 py-3 font-semibold text-white shadow-lg transition-transform focus:translate-y-0"
      >
        Skip to main content
      </a>
      <main id="main-content" tabIndex={-1} className="grid min-h-dvh place-items-center">
        {children}
      </main>
    </div>
  );
}

export function PartnerAppShell({
  children,
  checkSupportSession = fetchSupportSessionContext,
}: {
  children: React.ReactNode;
  checkSupportSession?: typeof fetchSupportSessionContext;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const supportContext = useSupportSession();
  const isAdminWorkspace = pathname === "/manage";
  const isAccountWorkspace = pathname === "/me";
  const [session, setSession] = useState<SessionSummary | null | undefined>(undefined);
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const publicRoute = isPartnerPublicPath(pathname);
  const privatePilotSessionReady =
    session?.scopes.privatePilotAutoAdmin === true;
  const companionEnabled = session?.scopes.companionEnabled === true;
  const companionRouteBlocked =
    Boolean(session) &&
    pathname.startsWith("/partner/contacts") &&
    !companionEnabled;

  useEffect(() => {
    if (privatePilotSessionReady) return;
    const controller = new AbortController();
    partnerFetch<SessionSummary>("/api/partner/me", { signal: controller.signal }, {
      fallbackMessage: "Your private schedule could not be opened.",
      redirectForStepUp: false,
    })
      .then((data) => {
        if (!isSessionSummary(data)) throw new Error("The sign-in response was incomplete.");
        setSession(data);
        if (!data.user.username && !publicRoute && pathname !== "/me") {
          router.replace("/me?setupUsername=1");
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof PartnerHttpError && reason.status === 401) {
          setSession(null);
          if (!publicRoute) {
            router.replace(signInPathFor(canonicalSessionReturnPath(pathname, window.location.search)));
          }
          return;
        }
        setSessionError(
          reason instanceof Error ? reason.message : "Your private schedule could not be opened.",
        );
      });
    return () => controller.abort();
  }, [pathname, privatePilotSessionReady, publicRoute, router, sessionAttempt]);

  const [localSupportSession, setLocalSupportSession] = useState<SupportSessionContextDto | null>(null);
  const supportContextRef = useRef(supportContext);
  useEffect(() => {
    supportContextRef.current = supportContext;
  }, [supportContext]);
  const supportSession = supportContext ? supportContext.supportSession : localSupportSession;

  useEffect(() => {
    if (!session) return;
    let unmounted = false;
    void checkSupportSession().then((ctx) => {
      if (!unmounted) {
        setLocalSupportSession(ctx);
        supportContextRef.current?.setSupportSession(ctx);
      }
    }).catch(() => undefined);
    return () => {
      unmounted = true;
    };
  }, [checkSupportSession, pathname, session]);

  async function handleExitSupport() {
    await exitSupportModeSession();
    setLocalSupportSession(null);
    supportContextRef.current?.setSupportSession(null);
    router.refresh();
  }

  useEffect(() => {
    if (companionRouteBlocked) router.replace("/");
  }, [companionRouteBlocked, router]);

  if (!publicRoute && session === undefined && !sessionError) {
    if (isAdminWorkspace || isAccountWorkspace) {
      return (
        <PrivateSessionFrame>
          {supportSession && (
            <SupportModeActiveBanner
              actorDisplayName="Administrator"
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExitSupport}
            />
          )}
          <h1 className="sr-only">{isAdminWorkspace ? "Administrator workspace" : "Your account"}</h1>
          <div className="text-center" role="status" aria-live="polite">
            <LoaderCircle className="mx-auto size-7 animate-spin text-[var(--pp-accent-deep)]" aria-hidden="true" />
            <p className="mt-4 text-sm font-semibold text-[var(--pp-ink-muted)]">
              Checking your secure sign-in...
            </p>
            <p className="mt-1 text-xs text-[var(--pp-ink-muted)]">This should take only a few seconds.</p>
          </div>
        </PrivateSessionFrame>
      );
    }
    return (
      <div className="grid min-h-dvh place-items-center bg-[var(--pp-canvas)] px-5">
        {supportSession && (
          <div className="fixed top-0 inset-x-0 z-50">
            <SupportModeActiveBanner
              actorDisplayName="Administrator"
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExitSupport}
            />
          </div>
        )}
        <div className="text-center" role="status" aria-live="polite">
          <LoaderCircle className="mx-auto size-7 animate-spin text-[var(--pp-accent-deep)]" aria-hidden="true" />
          <p className="mt-4 text-sm font-semibold text-[var(--pp-ink-muted)]">
            Checking your secure sign-in...
          </p>
          <p className="mt-1 text-xs text-[var(--pp-ink-muted)]">This should take only a few seconds.</p>
        </div>
        {!isAdminWorkspace && <SupportButton />}
      </div>
    );
  }

  if (!publicRoute && session === undefined && sessionError) {
    if (isAdminWorkspace || isAccountWorkspace) {
      return (
        <PrivateSessionFrame>
          {supportSession && (
            <SupportModeActiveBanner
              actorDisplayName="Administrator"
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExitSupport}
            />
          )}
          <section className="w-full max-w-md rounded-[24px] border border-[var(--pp-line)] bg-[var(--pp-paper)] p-6 text-center shadow-sm">
            <h1 className="text-xl font-semibold">{isAdminWorkspace ? "Administrator workspace did not open" : "Account did not open"}</h1>
            <p role="alert" className="mt-3 text-sm leading-6 text-[var(--pp-ink-muted)]">{sessionError}</p>
            <div className="mt-6 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => { setSessionError(""); setSessionAttempt((value) => value + 1); }} className="min-h-12 rounded-xl bg-[var(--pp-accent-strong)] px-4 text-sm font-semibold text-white">Try again</button>
              <Link href="/signin" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[var(--pp-line)] bg-white px-4 text-sm font-semibold">Go to sign in</Link>
            </div>
            <button type="button" onClick={() => router.back()} className="mt-2 min-h-12 w-full rounded-xl px-4 text-sm font-semibold text-[var(--pp-ink-soft)] underline underline-offset-4">Go back</button>
          </section>
        </PrivateSessionFrame>
      );
    }
    return (
      <div className="grid min-h-dvh place-items-center bg-[var(--pp-canvas)] px-5">
        {supportSession && (
          <div className="fixed top-0 inset-x-0 z-50">
            <SupportModeActiveBanner
              actorDisplayName="Administrator"
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExitSupport}
            />
          </div>
        )}
        <section className="w-full max-w-md rounded-[24px] border border-[var(--pp-line)] bg-[var(--pp-paper)] p-6 text-center shadow-sm">
          <h1 className="text-xl font-semibold">Schedule did not open</h1>
          <p role="alert" className="mt-3 text-sm leading-6 text-[var(--pp-ink-muted)]">{sessionError}</p>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => { setSessionError(""); setSessionAttempt((value) => value + 1); }} className="min-h-12 rounded-xl bg-[var(--pp-accent-strong)] px-4 text-sm font-semibold text-white">Try again</button>
            <Link href="/signin" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[var(--pp-line)] bg-white px-4 text-sm font-semibold">Go to sign in</Link>
          </div>
          <button type="button" onClick={() => router.back()} className="mt-2 min-h-12 w-full rounded-xl px-4 text-sm font-semibold text-[var(--pp-ink-soft)] underline underline-offset-4">Go back</button>
        </section>
        {!isAdminWorkspace && <SupportButton />}
      </div>
    );
  }

  if (companionRouteBlocked) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[var(--pp-canvas)] px-5">
        {supportSession && (
          <div className="fixed top-0 inset-x-0 z-50">
            <SupportModeActiveBanner
              actorDisplayName="Administrator"
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExitSupport}
            />
          </div>
        )}
        <div className="text-center" role="status" aria-live="polite">
          <LoaderCircle className="mx-auto size-7 animate-spin text-[var(--pp-accent-deep)]" aria-hidden="true" />
          <p className="mt-4 text-sm font-semibold text-[var(--pp-ink-muted)]">Opening your schedule...</p>
        </div>
      </div>
    );
  }

  const canManage = Boolean(
    session?.scopes.isAppAdmin ||
      session?.scopes.managedGroupIds.length ||
      session?.scopes.managedUnitIds.length,
  );
  const displayItems = isAccountWorkspace
    ? mainItems.filter((item) => item.href === "/me")
    : companionEnabled
      ? mainItems
      : mainItems.filter((item) => item.href === "/me");
  const showCompanion = companionEnabled && !isAccountWorkspace;
  const compactUserName = session?.user.displayName ?? "";

  const strangerView = publicRoute && !session;

  return (
    <div className={`partner-app min-h-dvh text-[var(--pp-ink)] ${isAdminWorkspace ? "bg-[#f4f1eb]" : "bg-[var(--pp-canvas)]"}`}>
      <a
        href="#main-content"
        className="fixed left-3 top-3 z-[100] -translate-y-24 rounded-xl bg-[var(--pp-accent-deep)] px-4 py-3 font-semibold text-white shadow-lg transition-transform focus:translate-y-0"
      >
        Skip to main content
      </a>
      {supportSession && (
        <SupportModeActiveBanner
          actorDisplayName={session ? session.user.displayName : "Administrator"}
          subjectDisplayName={supportSession.subject.displayName}
          reason={supportSession.session.reason}
          expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
          onExit={handleExitSupport}
        />
      )}
      {!isAdminWorkspace && <header className="sticky top-0 z-40 border-b border-[var(--pp-line)] bg-[color-mix(in_srgb,var(--pp-paper)_95%,transparent)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-5 lg:px-8">
          <Link href={strangerView || !showCompanion ? "/" : "/partner"} className="flex min-h-12 items-center gap-3 rounded-xl">
            <Image src="/app-icon.svg" alt="" width={36} height={36} className="size-9 rounded-xl" priority />
            <span>
              <span className="block text-sm font-semibold leading-tight">{strangerView || isAdminWorkspace || !showCompanion ? "LV Zion App" : "Preaching Companion"}</span>
              <span className="block text-[11px] font-medium text-[var(--pp-ink-soft)]">{isAdminWorkspace ? "Administrator workspace" : strangerView ? "Church schedules and ministry tools" : showCompanion ? "Assignment to follow-up" : "Shared account"}</span>
            </span>
          </Link>

          <div className="flex items-center gap-2">
            {showCompanion && !strangerView && <span className="hidden min-h-8 items-center rounded-full bg-[var(--pp-accent-tint)] px-3 text-[11px] font-bold text-[var(--pp-accent-deep)] sm:inline-flex">
              Private pilot
            </span>}
            {session ? (
              <Link href="/me" className="hidden min-h-12 items-center gap-2 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-surface)] px-3 text-sm font-semibold shadow-[0_1px_2px_rgba(44,52,64,0.05)] sm:flex">
                <span className="grid size-8 place-items-center rounded-full bg-[var(--pp-accent-tint)] text-xs text-[var(--pp-accent-deep)]">
                  {compactUserName.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-40 truncate">{session.user.memberTitle ? `${TITLE_LABELS[session.user.memberTitle]} ${compactUserName}` : compactUserName}</span>
                <ChevronDown className="size-4 text-[var(--pp-ink-muted)]" aria-hidden="true" />
              </Link>
            ) : (
              <Link href="/signin" className="inline-flex min-h-12 items-center rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-surface)] px-4 text-sm font-semibold hover:border-[var(--pp-accent)]">
                Sign in
              </Link>
            )}
            {canManage && !isAdminWorkspace && (
              <Link href="/manage" aria-label="Administrator settings" className="inline-flex min-h-12 items-center gap-2 rounded-2xl px-3 text-sm font-semibold text-[var(--pp-ink-soft)] hover:bg-[var(--pp-surface-muted)]">
                <Settings2 className="size-5" aria-hidden="true" />
                <span className="hidden lg:inline">Organization</span>
              </Link>
            )}
          </div>
        </div>
      </header>}

      <div className="mx-auto flex max-w-[1440px]">
        {strangerView || isAdminWorkspace ? null : (
        <aside aria-label="Primary navigation" className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-56 shrink-0 border-r border-[var(--pp-line)] bg-[var(--pp-paper)] px-4 py-6 lg:block">
          <nav aria-label="Primary" className="space-y-1">
            {displayItems.map((item) => (
              <ShellLink key={item.href} item={item} pathname={pathname} />
            ))}
          </nav>
          <p className="absolute bottom-6 left-5 right-5 text-xs leading-5 text-[var(--pp-ink-muted)]">
            Contact details stay with owners, named partners, or an owner’s shared group.
          </p>
        </aside>
        )}

        <main id="main-content" tabIndex={-1} className={`min-w-0 flex-1 px-5 pt-6 sm:px-7 lg:px-8 lg:pb-10 lg:pt-8 ${strangerView ? "pb-16" : "pb-32"}`}>{children}</main>
      </div>

      {strangerView || isAdminWorkspace ? null : (
      <nav aria-label="Primary" className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-40 mx-auto max-w-xl rounded-[1.4rem] border border-[var(--pp-line)] bg-[color-mix(in_srgb,var(--pp-surface)_96%,transparent)] p-1.5 shadow-[0_12px_32px_rgba(44,52,64,0.14)] backdrop-blur lg:hidden">
        <div className={`grid ${displayItems.length > 1 ? "grid-cols-5" : "grid-cols-1"}`}>
          {displayItems.map((item) => {
            const active = item.href === "/partner" ? pathname === item.href : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[1rem] px-1 text-[11px] font-semibold transition-colors ${active ? "bg-[var(--pp-accent-strong)] text-white shadow-sm" : "text-[var(--pp-ink-soft)] hover:bg-[var(--pp-surface-muted)]"}`}>
                <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
      )}
      {!isAdminWorkspace && <SupportButton />}
    </div>
  );
}

function ShellLink({ item, pathname }: { item: (typeof mainItems)[number]; pathname: string }) {
  const active = item.href === "/partner" ? pathname === item.href : pathname.startsWith(item.href);
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-semibold transition-colors ${active ? "bg-[var(--pp-accent-tint)] text-[var(--pp-accent-deep)]" : "text-[var(--pp-ink-soft)] hover:bg-[var(--pp-surface-muted)]"}`}>
      <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
      {item.label}
    </Link>
  );
}
