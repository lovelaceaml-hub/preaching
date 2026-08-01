"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, DoorOpen, House, MapPinned } from "lucide-react";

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
      <div className="mx-auto flex max-w-[1600px] items-center gap-1 px-2 py-1 sm:px-3">
        <Link
          href="/"
          aria-label="LV Zion home"
          className={`inline-flex size-10 items-center justify-center rounded-lg text-xl leading-none transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${pathname === "/" ? "bg-white/20" : ""}`}
        >
          <House className="size-5" aria-hidden="true" />
        </Link>
        {modules.map((module) => {
          const active = pathname === module.match || pathname.startsWith(`${module.match}/`);
          const Icon = module.icon;
          return (
            <Link
              key={module.href}
              href={module.href}
              aria-label={module.label}
              aria-current={active ? "page" : undefined}
              className={`inline-flex size-10 items-center justify-center rounded-lg text-xl leading-none transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? "bg-white text-[#27343d]" : ""}`}
            >
              <Icon className="size-5" aria-hidden="true" />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
