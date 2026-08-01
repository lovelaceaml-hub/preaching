"use client";

import { usePathname } from "next/navigation";
import { BottomNav, TopBar } from "@/components/Nav";

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isIndependentApp =
    pathname === "/" ||
    pathname === "/offline" ||
    pathname.startsWith("/partner") ||
    pathname.startsWith("/companion-directions") ||
    pathname === "/rooms" ||
    pathname.startsWith("/rooms/") ||
    pathname.startsWith("/rooms-directions") ||
    pathname.startsWith("/rooms-preview") ||
    pathname.startsWith("/worship") ||
    pathname.startsWith("/worship-directions");

  if (isIndependentApp) {
    return <>{children}</>;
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
