"use client";

import {
  CalendarDays,
  ChevronDown,
  CircleUserRound,
  ClipboardCheck,
  MapPin,
  Settings2,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type SessionSummary = {
  user: { displayName: string };
  scopes: { isAppAdmin: boolean; managedGroupIds: number[]; managedUnitIds: number[] };
};

const mainItems = [
  { href: "/partner", label: "Today", icon: ClipboardCheck },
  { href: "/partner/schedule", label: "Schedule", icon: CalendarDays },
  { href: "/partner/manage", label: "People", icon: UsersRound },
  { href: "/partner/places", label: "Places", icon: MapPin },
  { href: "/partner/me", label: "Me", icon: CircleUserRound },
] as const;

export function PartnerAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<SessionSummary | null | undefined>(undefined);
  const publicRoute = pathname === "/partner/access" ||
    pathname.startsWith("/partner/join/") ||
    pathname.startsWith("/partner/recover/");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/partner/me", { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        setSession(data);
        if (!data && !publicRoute) router.replace("/partner/access");
      })
      .catch(() => {
        setSession(null);
        if (!publicRoute) router.replace("/partner/access");
      });
    return () => controller.abort();
  }, [pathname, publicRoute, router]);

  if (!publicRoute && !session) {
    return <div className="grid min-h-dvh place-items-center bg-[#f6f3ef]"><p className="text-sm font-semibold text-[#716b63]">Opening your private schedule…</p></div>;
  }

  const canManage = Boolean(
    session?.scopes.isAppAdmin ||
      session?.scopes.managedGroupIds.length ||
      session?.scopes.managedUnitIds.length,
  );
  const displayItems = canManage ? mainItems : mainItems.filter((item) => item.href !== "/partner/manage");

  return (
    <div className="min-h-dvh bg-[#f6f3ef] text-[#2c3440]">
      <a
        href="#partner-main-content"
        className="fixed left-3 top-3 z-[100] -translate-y-24 rounded-xl bg-[#80351f] px-4 py-3 font-semibold text-white shadow-lg transition-transform focus:translate-y-0"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b border-[#ddd7cf] bg-[#fbfbfa]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-5 lg:px-8">
          <Link href="/partner" className="flex min-h-11 items-center gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a84f35]">
            <span className="grid size-9 place-items-center rounded-xl bg-[#a84f35] text-sm font-bold tracking-tight text-white">PP</span>
            <span>
              <span className="block text-sm font-semibold leading-tight">Preaching Partner</span>
              <span className="block text-[11px] font-medium text-[#777066]">Prime Time scheduling</span>
            </span>
          </Link>

          <div className="flex items-center gap-2">
            {session ? (
              <Link href="/partner/me" className="hidden min-h-11 items-center gap-2 rounded-xl border border-[#ddd7cf] bg-white px-3 text-sm font-semibold sm:flex">
                <span className="grid size-7 place-items-center rounded-full bg-[#ece3db] text-xs text-[#7b3e2c]">
                  {session.user.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-40 truncate">{session.user.displayName}</span>
                <ChevronDown className="size-4 text-[#777066]" aria-hidden="true" />
              </Link>
            ) : (
              <Link href="/partner/access" className="inline-flex min-h-11 items-center rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-semibold hover:border-[#a84f35]">
                Sign in
              </Link>
            )}
            {session?.scopes.isAppAdmin && (
              <Link href="/partner/manage" aria-label="Organization settings" className="grid size-11 place-items-center rounded-xl text-[#625d56] hover:bg-[#eee9e3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a84f35]">
                <Settings2 className="size-5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1440px]">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-56 shrink-0 border-r border-[#ddd7cf] bg-[#fbfbfa] px-4 py-6 lg:block">
          <nav aria-label="Primary" className="space-y-1">
            {displayItems.map((item) => (
              <ShellLink key={item.href} item={item} pathname={pathname} />
            ))}
          </nav>
          <p className="absolute bottom-6 left-5 right-5 text-xs leading-5 text-[#817a70]">
            Your age group is the private visibility boundary.
          </p>
        </aside>

        <main id="partner-main-content" tabIndex={-1} className="min-w-0 flex-1 px-5 pb-28 pt-6 sm:px-7 lg:px-8 lg:pb-10 lg:pt-8">{children}</main>
      </div>

      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-[#d8d1c9] bg-[#fbfbfa]/97 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className={`mx-auto grid max-w-xl ${displayItems.length === 4 ? "grid-cols-4" : "grid-cols-5"}`}>
          {displayItems.map((item) => {
            const active = item.href === "/partner" ? pathname === item.href : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`flex min-h-16 flex-col items-center justify-center gap-1 px-2 text-xs font-semibold ${active ? "text-[#9b472f]" : "text-[#69635c]"}`}>
                <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function ShellLink({ item, pathname }: { item: (typeof mainItems)[number]; pathname: string }) {
  const active = item.href === "/partner" ? pathname === item.href : pathname.startsWith(item.href);
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a84f35] ${active ? "bg-[#eee3dc] text-[#8c3f2a]" : "text-[#615c55] hover:bg-[#f0ece7]"}`}>
      <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
      {item.label}
    </Link>
  );
}
