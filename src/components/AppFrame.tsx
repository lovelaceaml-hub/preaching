"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { LvZionModuleNav } from "@/components/LvZionModuleNav";
import { PublicAccessNotice } from "@/components/PublicAccessNotice";
import { BottomNav, TopBar } from "@/components/Nav";
import { isPartnerPublicPath, isPathOrChild } from "@/lib/partner/navigation";

export function AppFrame({
  children,
  publicDemo,
}: {
  children: React.ReactNode;
  publicDemo: boolean;
}) {
  const pathname = usePathname();
  /**
   * Pages that carry their own composition and must NOT be wrapped in the
   * legacy Prime Time bars.
   *
   * `/signin` and `/signup` belong here for a concrete reason: `/signup` used
   * to BE the legacy Prime Time sign-up wizard, so without this the church's
   * new account form renders under an "LV Preaching" header offering Board,
   * Locations and My Sign-ups — every one of which the proxy bounces home,
   * because Prime Time is shut. The first page a stranger ever sees would be a
   * row of dead links.
   */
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

  /**
   * The lobby display is furniture, not an app. It hangs on a wall with no
   * keyboard and nobody standing at it, so a navigation bar on it is a row of
   * links that can never be followed — and it steals height the schedule needs.
   */
  const isLobbyDisplay = pathname === "/rooms/tv" || pathname === "/demo/rooms/tv";

  /**
   * A signed-out visitor on the front door, the sign-in screen, or a page they
   * reached from a link in their own inbox is not inside the app yet. Showing
   * them a module switcher offers three destinations that all bounce straight
   * back to sign-in, which reads as a broken site on the very first page a
   * stranger ever sees. `isPartnerPublicPath` is the same single list AppShell
   * uses; do not start a second copy here.
   */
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

  /**
   * Say once, on every public module page, that sign-in is not open yet. The
   * home page carries the same sentence in its own composition.
   */
  const showsAccessNotice = publicDemo && pathname.startsWith("/demo/") && !isLobbyDisplay;
  const hasChrome = hasModuleNavigation || showsAccessNotice;

  if (isIndependentApp) {
    return (
      <>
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
    );
  }

  return (
    <>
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
  );
}

/**
 * Publishes the real height of the shared chrome as `--lv-zion-chrome`.
 *
 * The Worship demo canvas is `position: fixed` and has to be pushed down by
 * however tall this band actually is. It used to assume 48px, which was true
 * only while the switcher was icon-only and there was nothing under it. Labels
 * and the public notice both change that height, and the notice changes it
 * again when it wraps — so the number is measured rather than assumed, and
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
