"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, DoorOpen, MapPinned } from "lucide-react";

/**
 * The one piece of chrome every public visitor sees on every page.
 *
 * It used to be four unlabeled icon squares. An icon of a door does not say
 * "Study Rooms" to somebody opening the link for the first time from a phone in
 * the lobby, and `DESIGN.md` rules out unexplained icon-only tabs for exactly
 * that reason. The labels are now real text at every width; the icons stay as
 * reinforcement on wider screens, where there is room for both.
 *
 * "LV Zion" is the way home. A wordmark that reads as the site's name is a
 * clearer way back than a house glyph, and it costs no extra row.
 */
export function LvZionModuleNav({
  publicDemo,
  preachingEnabled,
}: {
  publicDemo: boolean;
  /**
   * Whether the real Preaching module answers at all.
   *
   * The go-live flip on August 7, 2026 opened Worship Duty and Study Rooms and
   * deliberately left Preaching Companion closed, so `/partner` returns 404 for
   * everybody — including signed-in members. A tab pointing at it would be a
   * dead link in the one piece of chrome on every single page. The demo branch
   * is unaffected: `/demo/preaching` is its own page and always answers.
   */
  preachingEnabled: boolean;
}) {
  const pathname = usePathname();
  const modules = publicDemo
    ? [
      { href: "/demo/worship", label: "Worship", full: "Worship Duty", icon: CalendarDays, match: "/demo/worship" },
      { href: "/demo/preaching", label: "Preaching", full: "Preaching", icon: MapPinned, match: "/demo/preaching" },
      { href: "/demo/rooms", label: "Rooms", full: "Study Rooms", icon: DoorOpen, match: "/demo/rooms" },
    ]
    : [
      { href: "/worship", label: "Worship", full: "Worship Duty", icon: CalendarDays, match: "/worship" },
      ...(preachingEnabled
        ? [{ href: "/partner", label: "Preaching", full: "Preaching", icon: MapPinned, match: "/partner" }]
        : []),
      { href: "/rooms", label: "Rooms", full: "Study Rooms", icon: DoorOpen, match: "/rooms" },
    ];

  return (
    <nav
      aria-label="LV Zion apps"
      className="relative z-[100] border-b border-[#d7d0c5] bg-[#27343d] text-white"
    >
      <div className="mx-auto flex max-w-[1600px] items-center gap-2 px-3 py-1.5 sm:gap-3 sm:px-4">
        <Link
          href="/"
          className="shrink-0 rounded-lg px-1.5 py-2 text-sm font-semibold tracking-[-0.01em] text-white/95 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          LV Zion
        </Link>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/20" />
        <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
          {modules.map((module) => {
            const active = pathname === module.match || pathname.startsWith(`${module.match}/`);
            const Icon = module.icon;
            return (
              <Link
                key={module.href}
                href={module.href}
                aria-label={module.full}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold leading-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:flex-none sm:px-3 sm:text-sm ${
                  active
                    ? "bg-white text-[#27343d]"
                    : "text-white/85 hover:bg-white/15 hover:text-white"
                }`}
              >
                <Icon className="hidden size-4 shrink-0 sm:block" aria-hidden="true" />
                <span className="truncate">{module.label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
