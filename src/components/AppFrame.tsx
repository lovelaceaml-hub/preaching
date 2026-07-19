"use client";

import { usePathname } from "next/navigation";
import { BottomNav, TopBar } from "@/components/Nav";

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPartnerApp = pathname.startsWith("/partner");

  if (isPartnerApp) {
    return <>{children}</>;
  }

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-4 sm:pb-10">{children}</main>
      <BottomNav />
    </>
  );
}
