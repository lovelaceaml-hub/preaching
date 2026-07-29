"use client";

import {
  BriefcaseBusiness,
  CalendarDays,
  Clock3,
  Copy,
  Download,
  Home,
  MapPin,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

type Profile = {
  preferredLocationId: number | null;
  homeLocation: string;
  workLocation: string;
  workHours: string;
  workSchedule: string;
  version: number;
};

type Location = {
  id: number;
  name: string;
  address: string;
  active: boolean;
};

const fieldClass = "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 py-2 text-sm font-semibold";

export function PreachingProfileSettings() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [calendarUrl, setCalendarUrl] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    Promise.all([
      partnerFetch<{ profile: Profile }>("/api/partner/preaching-profile"),
      partnerFetch<{ clusters: Array<{ locations: Location[] }> }>("/api/directory"),
    ])
      .then(([profileResult, directory]) => {
        setProfile(profileResult.profile);
        setLocations(
          directory.clusters
            .flatMap((cluster) => cluster.locations)
            .filter((location) => location.active)
            .sort((left, right) => left.name.localeCompare(right.name)),
        );
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : "Preaching details could not be loaded.");
      });
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    setBusy("profile");
    setError("");
    setMessage("");
    try {
      const result = await partnerFetch<{ profile: Profile }>(
        "/api/partner/preaching-profile",
        { method: "PUT", body: JSON.stringify(profile) },
        { fallbackMessage: "Your preaching details could not be saved." },
      );
      setProfile(result.profile);
      setMessage("Your preaching details are saved privately.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your preaching details could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function createFeed() {
    setBusy("calendar");
    setError("");
    setMessage("");
    try {
      const result = await partnerFetch<{ path: string }>(
        "/api/partner/calendar-feed",
        { method: "POST" },
        { fallbackMessage: "Calendar sync could not be created." },
      );
      const url = `${window.location.origin}${result.path}`;
      setCalendarUrl(url);
      setMessage("Your private always-sync calendar link is ready.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Calendar sync could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function copyFeed() {
    try {
      await navigator.clipboard.writeText(calendarUrl);
      setMessage("Calendar link copied. Add it as a subscribed calendar in the calendar app you choose.");
    } catch {
      setMessage("Select and copy the calendar link below.");
    }
  }

  async function revokeFeed() {
    setBusy("calendar");
    setError("");
    try {
      await partnerFetch(
        "/api/partner/calendar-feed",
        { method: "DELETE" },
        { fallbackMessage: "Calendar sync could not be turned off." },
      );
      setCalendarUrl("");
      setMessage("Always-sync access was turned off.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Calendar sync could not be turned off.");
    } finally {
      setBusy("");
    }
  }

  if (!profile && !error) {
    return <section className="h-72 animate-pulse rounded-[24px] bg-[#e9e4de]" aria-label="Loading preaching details" />;
  }

  return (
    <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-5 sm:p-7">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><CalendarDays className="size-5" /></span>
        <div>
          <h2 className="text-xl font-semibold">My preaching availability</h2>
          <p className="mt-1 text-sm leading-6 text-[#716b63]">Your home and work details are encrypted and used only to help you plan. They are not shown on the member availability board.</p>
        </div>
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message}</p>}
      <Link href="/partner/availability" className="mt-5 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-[#d8d0c6] bg-white px-4 font-semibold">
        <span><span className="block">Days, times, and repeat schedule</span><span className="mt-1 block text-xs font-normal text-[#716b63]">Every day, 6:00 AM–10:00 PM · repeat until changed · optional weekly confirmation</span></span>
        <RefreshCw className="size-5 shrink-0 text-[#97442f]" />
      </Link>
      {profile && (
        <form onSubmit={save} className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold sm:col-span-2"><span className="flex items-center gap-2"><MapPin className="size-4 text-[#97442f]" />Preferred preaching location</span>
            <select value={profile.preferredLocationId ?? ""} onChange={(event) => setProfile({ ...profile, preferredLocationId: event.target.value ? Number(event.target.value) : null })} className={fieldClass}>
              <option value="">No preferred place yet</option>
              {locations.map((location) => <option key={location.id} value={location.id}>{location.name} · {location.address}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold"><span className="flex items-center gap-2"><Home className="size-4 text-[#97442f]" />Home location</span>
            <input value={profile.homeLocation} onChange={(event) => setProfile({ ...profile, homeLocation: event.target.value })} maxLength={500} autoComplete="off" placeholder="Cross streets or area" className={fieldClass} />
          </label>
          <label className="text-sm font-semibold"><span className="flex items-center gap-2"><BriefcaseBusiness className="size-4 text-[#97442f]" />Work location</span>
            <input value={profile.workLocation} onChange={(event) => setProfile({ ...profile, workLocation: event.target.value })} maxLength={500} autoComplete="off" placeholder="Cross streets or area" className={fieldClass} />
          </label>
          <label className="text-sm font-semibold"><span className="flex items-center gap-2"><Clock3 className="size-4 text-[#97442f]" />Work hours</span>
            <input value={profile.workHours} onChange={(event) => setProfile({ ...profile, workHours: event.target.value })} maxLength={500} autoComplete="off" placeholder="Example: 8:00 AM–4:30 PM" className={fieldClass} />
          </label>
          <label className="text-sm font-semibold">Work schedule
            <textarea value={profile.workSchedule} onChange={(event) => setProfile({ ...profile, workSchedule: event.target.value })} maxLength={2000} rows={3} placeholder="Example: Monday–Friday; rotating Saturday every other week" className={`${fieldClass} py-3`} />
          </label>
          <button disabled={busy === "profile"} className="min-h-12 rounded-xl bg-[#9b472f] px-5 font-semibold text-white disabled:opacity-60 sm:col-span-2">{busy === "profile" ? "Saving…" : "Save preaching details"}</button>
        </form>
      )}
      <div className="mt-6 border-t border-[#ddd6ce] pt-5">
        <h3 className="font-semibold">Add confirmed schedules to a calendar</h3>
        <p className="mt-1 text-sm leading-6 text-[#716b63]">Use one-time download for the schedules confirmed now. Use always sync when future changes and cancellations must update in your calendar.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href="/api/partner/calendar-export" className={secondaryButton}><Download className="size-4" />One-time download</a>
          <button type="button" disabled={busy === "calendar"} onClick={() => void createFeed()} className={secondaryButton}><RefreshCw className="size-4" />{calendarUrl ? "Replace sync link" : "Create always-sync link"}</button>
          {calendarUrl && <button type="button" onClick={() => void revokeFeed()} disabled={busy === "calendar"} className={secondaryButton}>Turn off sync</button>}
        </div>
        {calendarUrl && <div className="mt-3 flex gap-2"><input readOnly value={calendarUrl} aria-label="Private calendar subscription link" className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#cfc7bd] bg-white px-3 text-xs" /><button type="button" onClick={() => void copyFeed()} className={secondaryButton}><Copy className="size-4" />Copy</button></div>}
        <p className="mt-3 text-xs leading-5 text-[#716b63]">Treat the always-sync link like a password. Anyone with it could read your preaching schedule. Replacing or turning it off revokes the old link.</p>
      </div>
    </section>
  );
}
