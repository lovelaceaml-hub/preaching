"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DoorOpen, House, MapPinned, CalendarDays } from "lucide-react";

export function LvZionModuleNav({ publicDemo }: { publicDemo: boolean }) {
  const pathname = usePathname();
  const modules = publicDemo
    ? [
      { href: "/demo/worship", label: "Worship Duty", icon: CalendarDays, match: "/demo/worship" },
      { href: "/demo/preaching", label: "Preaching", icon: MapPinned, match: "/demo/preaching" },
      { href: "/demo/rooms", label: "Study Rooms", icon: DoorOpen, match: "/demo/rooms" },
      ]
    : [
      { href: "/worship", label: "Worship Duty", icon: CalendarDays, match: "/worship" },
      { href: "/partner", label: "Preaching", icon: MapPinned, match: "/partner" },
      { href: "/rooms", label: "Study Rooms", icon: DoorOpen, match: "/rooms" },
      ];

  return (
    <nav
      aria-label="LV Zion apps"
      className="relative z-[100] border-b border-[#d7d0c5] bg-[#27343d] text-white"
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-1 gap-y-1 px-3 py-2 sm:px-5">
        <Link
          href="/"
          aria-label="LV Zion home"
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${pathname === "/" ? "bg-white/20" : ""}`}
        >
          <House className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">Home</span>
        </Link>
        <span className="hidden h-5 w-px bg-white/25 sm:block" aria-hidden="true" />
        {modules.map((module) => {
          const Icon = module.icon;
          const active = pathname === module.match || pathname.startsWith(`${module.match}/`);
          return (
            <Link
              key={module.href}
              href={module.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? "bg-white text-[#27343d]" : ""}`}
            >
              <Icon className="size-4" aria-hidden="true" />
              {module.label}
            </Link>
          );
        })}
        {publicDemo ? (
          <span className="ml-auto hidden text-xs font-medium text-[#dbe3e5] md:inline">Public demo · sample information only</span>
        ) : null}
      </div>
    </nav>
  );
}
