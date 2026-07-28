"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLang } from "@/lib/i18n";

const TABS = [
  { href: "/prime-time", key: "navHome", icon: "🏠" },
  { href: "/signup", key: "navSignup", icon: "✍️" },
  { href: "/board", key: "navBoard", icon: "📋" },
  { href: "/locations", key: "navLocations", icon: "📍" },
  { href: "/me", key: "navMe", icon: "👤" },
] as const;

export function TopBar() {
  const { lang, setLang, t } = useLang();
  return (
    <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-2.5">
        <Link href="/prime-time" className="flex items-center gap-2 font-bold text-indigo-900">
          <span className="text-lg">📣</span>
          <span>{t("appName")}</span>
        </Link>
        <div className="flex items-center gap-3">
          <nav className="hidden gap-1 sm:flex">
            {TABS.map((tab) => (
              <NavLink key={tab.href} href={tab.href} label={t(tab.key)} />
            ))}
          </nav>
          <button
            onClick={() => setLang(lang === "en" ? "es" : "en")}
            className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800"
            aria-label="Switch language"
          >
            {lang === "en" ? "Español" : "English"}
          </button>
        </div>
      </div>
    </header>
  );
}

function NavLink({ href, label }: { href: string; label: string }) {
  const pathname = usePathname();
  const active = pathname === href;
  return (
    <Link
      href={href}
      className={`rounded-md px-3 py-1.5 text-sm font-medium ${
        active ? "bg-indigo-100 text-indigo-900" : "text-gray-600 hover:bg-gray-100"
      }`}
    >
      {label}
    </Link>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const { t } = useLang();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] sm:hidden">
      <div className="grid grid-cols-5">
        {TABS.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
                active ? "text-indigo-700" : "text-gray-500"
              }`}
            >
              <span className="text-base leading-none">{tab.icon}</span>
              {t(tab.key)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
