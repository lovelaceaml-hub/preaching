"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { LvZionModuleNav } from "@/components/LvZionModuleNav";
import { PublicAccessNotice } from "@/components/PublicAccessNotice";
import { BottomNav, TopBar } from "@/components/Nav";
import { isPartnerPublicPath, isPathOrChild } from "@/lib/partner/navigation";
import { SupportModeActiveBanner } from "@/components/partner/manage/SupportModePanel";
import { exitSupportModeSession, fetchSupportSessionContext, type SupportSessionContextDto } from "@/lib/partner/support-mode-client";
import { partnerFetch } from "@/lib/partner/client-http";

export interface SupportContextValue {
  supportSession: SupportSessionContextDto | null;
  setSupportSession: (session: SupportSessionContextDto | null) => void;
}

export const SupportContext = createContext<SupportContextValue | null>(null);

export function useSupportSession(): SupportContextValue | null {
  return useContext(SupportContext);
}

export function AppFrame({
  children,
  publicDemo,
}: {
  children: React.ReactNode;
  publicDemo: boolean;
}) {
  const pathname = usePathname();
  const [supportSession, setSupportSession] = useState<SupportSessionContextDto | null>(null);
  const [adminDisplayName, setAdminDisplayName] = useState<string>("Administrator");

  const isPublicOrSignedOut =
    pathname === "/signin" ||
    pathname === "/signup" ||
    pathname === "/offline" ||
    pathname.startsWith("/demo/") ||
    isPartnerPublicPath(pathname);

  const isAppShellRoute =
    isPathOrChild(pathname, "/manage") ||
    isPathOrChild(pathname, "/me") ||
    pathname.startsWith("/partner");

  useEffect(() => {
    if (isPublicOrSignedOut || isAppShellRoute) return;
    let unmounted = false;
    void fetchSupportSessionContext().then((ctx) => {
      if (!unmounted) setSupportSession(ctx);
    }).catch(() => undefined);
    return () => {
      unmounted = true;
    };
  }, [isAppShellRoute, isPublicOrSignedOut, pathname]);

  useEffect(() => {
    if (supportSession) {
      void partnerFetch<{ user?: { displayName: string } }>("/api/partner/me")
        .then((res) => {
          if (res?.user?.displayName) setAdminDisplayName(res.user.displayName);
        })
        .catch(() => undefined);
    }
  }, [supportSession]);

  async function handleExit() {
    await exitSupportModeSession();
    setSupportSession(null);
  }

  const isIndependentApp =
    pathname === "/" ||
    pathname === "/signin" ||
    pathname === "/signup" ||
    pathname.startsWith("/demo/") ||
    pathname === "/offline" ||
    pathname.startsWith("/partner") ||
    pathname.startsWith("/companion-directions") ||
    pathname === "/rooms" ||
    pathname.startsWith("/rooms/") ||
    pathname.startsWith("/rooms-directions") ||
    pathname.startsWith("/rooms-preview") ||
    pathname.startsWith("/rooms-unification-preview") ||
    pathname.startsWith("/lv-zion-admin-preview") ||
    isPathOrChild(pathname, "/manage") ||
    isPathOrChild(pathname, "/me") ||
    pathname.startsWith("/worship") ||
    pathname.startsWith("/worship-directions");

  const isLobbyDisplay = pathname === "/rooms/tv" || pathname === "/demo/rooms/tv";

  const hasModuleNavigation =
    !isLobbyDisplay &&
    !isPartnerPublicPath(pathname) &&
    (
      pathname.startsWith("/demo/") ||
      pathname === "/partner" ||
      pathname.startsWith("/partner/") ||
      pathname === "/rooms" ||
      pathname.startsWith("/rooms/") ||
      pathname === "/worship" ||
      pathname.startsWith("/worship/")
    );

  const showsAccessNotice = publicDemo && pathname.startsWith("/demo/") && !isLobbyDisplay;
  const hasChrome = hasModuleNavigation || showsAccessNotice;
  const contextValue = useMemo(
    () => ({ supportSession, setSupportSession }),
    [supportSession],
  );

  return (
    <SupportContext.Provider value={contextValue}>
      {isIndependentApp ? (
        <>
          {supportSession && !isAppShellRoute && (
            <SupportModeActiveBanner
              actorDisplayName={adminDisplayName}
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExit}
            />
          )}
          {hasChrome ? (
            <ChromeBand>
              {hasModuleNavigation ? (
                <LvZionModuleNav publicDemo={publicDemo} />
              ) : null}
              {showsAccessNotice ? <PublicAccessNotice /> : null}
            </ChromeBand>
          ) : null}
          {children}
        </>
      ) : (
        <>
          {supportSession && !isAppShellRoute && (
            <SupportModeActiveBanner
              actorDisplayName={adminDisplayName}
              subjectDisplayName={supportSession.subject.displayName}
              reason={supportSession.session.reason}
              expiresAt={{ iso: supportSession.session.expiresAt, timeZone: "America/Los_Angeles" }}
              onExit={handleExit}
            />
          )}
          <a
            href="#main-content"
            className="fixed left-3 top-3 z-[100] -translate-y-24 rounded-xl bg-indigo-700 px-4 py-3 font-semibold text-white shadow-lg transition-transform focus:translate-y-0"
          >
            Skip to main content
          </a>
          <TopBar />
          <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 pb-24 pt-4 sm:pb-10">{children}</main>
          <BottomNav />
        </>
      )}
    </SupportContext.Provider>
  );
}

/**
 * Publishes the real height of the shared chrome as `--lv-zion-chrome`.
 *
 * The Worship demo canvas is `position: fixed` and has to be pushed down by
 * however tall this band actually is. It used to assume 48px, which was true
 * only while the switcher was icon-only and there was nothing under it. Labels
 * and the public notice both change that height, and the notice changes it
 * again when it wraps, so the number is measured rather than assumed, and
 * re-measured on every resize and font swap.
 */
function ChromeBand({ children }: { children: React.ReactNode }) {
  const band = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = band.current;
    if (!element) return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty("--lv-zion-chrome", `${element.getBoundingClientRect().height}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--lv-zion-chrome");
    };
  }, []);

  return <div ref={band}>{children}</div>;
}
