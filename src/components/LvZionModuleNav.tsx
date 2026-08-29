"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, DoorOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { PARTNER_MODULES, type PartnerModule } from "@/lib/module-access";

// The API response is the server's access decision. This helper only projects
// the returned per-module decisions into tabs; it never derives access in the browser.
function moduleIdsFromDecisionDto(value: unknown): PartnerModule[] {
  if (!value || typeof value !== "object") return [];
  const scopes = (value as { scopes?: unknown }).scopes;
  if (!scopes || typeof scopes !== "object") return [];
  const moduleDecisions = (scopes as { moduleDecisions?: unknown }).moduleDecisions;
  if (!moduleDecisions || typeof moduleDecisions !== "object") return [];
  const decisions = moduleDecisions as Record<string, unknown>;
  return PARTNER_MODULES.filter((module) => {
    const decision = decisions[module];
    if (!decision || typeof decision !== "object") return false;
    const value = decision as { granted?: unknown; canActivate?: unknown; status?: unknown };
    return value.granted === true && value.canActivate === true && value.status === "active";
  });
}

async function moduleIdsFromServer(): Promise<PartnerModule[]> {
  const response = await fetch("/api/partner/me", {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (response.status === 401) return [];
  if (!response.ok) return [];
  return moduleIdsFromDecisionDto(await response.json());
}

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
}: {
  publicDemo: boolean;
}) {
  const pathname = usePathname();
  const [moduleIds, setModuleIds] = useState<readonly PartnerModule[]>(
    publicDemo ? PARTNER_MODULES : [],
  );

  useEffect(() => {
    let active = true;
    if (publicDemo) return () => { active = false; };

    moduleIdsFromServer()
      .catch(() => [])
      .then((ids) => {
        if (active) setModuleIds(ids);
      });

    return () => { active = false; };
  }, [publicDemo]);

  const modules = publicDemo
    ? [
      { href: "/demo/worship", label: "Worship", full: "Worship Duty", icon: CalendarDays, match: "/demo/worship" },
      { href: "/demo/rooms", label: "Rooms", full: "Study Rooms", icon: DoorOpen, match: "/demo/rooms" },
    ]
    : moduleIds.map((module) =>
      module === "worship"
        ? { href: "/worship", label: "Worship", full: "Worship Duty", icon: CalendarDays, match: "/worship" }
        : { href: "/rooms", label: "Rooms", full: "Study Rooms", icon: DoorOpen, match: "/rooms" },
    );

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
        {modules.length > 0 ? (
          <>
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
          </>
        ) : null}
      </div>
    </nav>
  );
}
