"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function LvZionModuleNav({ publicDemo }: { publicDemo: boolean }) {
  const pathname = usePathname();
  const modules = publicDemo
    ? [
      { href: "/demo/worship", label: "Worship Duty", emoji: "🙏", match: "/demo/worship" },
      { href: "/demo/preaching", label: "Preaching", emoji: "🎤", match: "/demo/preaching" },
      { href: "/demo/rooms", label: "Study Rooms", emoji: "📚", match: "/demo/rooms" },
    ]
    : [
      { href: "/worship", label: "Worship Duty", emoji: "🙏", match: "/worship" },
      { href: "/partner", label: "Preaching", emoji: "🎤", match: "/partner" },
      { href: "/rooms", label: "Study Rooms", emoji: "📚", match: "/rooms" },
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
          <span aria-hidden="true">🏠</span>
        </Link>
        {modules.map((module) => {
          const active = pathname === module.match || pathname.startsWith(`${module.match}/`);
          return (
            <Link
              key={module.href}
              href={module.href}
              aria-label={module.label}
              aria-current={active ? "page" : undefined}
              className={`inline-flex size-10 items-center justify-center rounded-lg text-xl leading-none transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? "bg-white text-[#27343d]" : ""}`}
            >
              <span aria-hidden="true">{module.emoji}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
