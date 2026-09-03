"use client";

import {
  Bell,
  BellOff,
  CalendarDays,
  CheckCircle2,
  Download,
  LoaderCircle,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import { buildWorshipStorageKey, WORSHIP_OFFLINE_DUTIES_OWNER_KEY } from "@/lib/worship/preview-storage";
import { DEFAULT_WORSHIP_MEMBER_PREFERENCES } from "@/lib/worship/settings";
import type { WorshipMemberPreferences } from "@/lib/worship/types";

// WorshipOfflineDuties.tsx reads the same key this builds, as a plain key
// string holding a plain JSON array (the stored value stays an un-enveloped
// array; only the key format goes through the account-scoped helper). The
// key is computed per actor rather than once at module scope so two members
// signed in on the same shared device get separate storage: a caller with no
// signed-in actor or viewer id falls back to "anonymous".
export function buildWorshipOfflineDutiesKey(actorId: string): string {
  return buildWorshipStorageKey({ actorId, kind: "offline-own-duties" });
}
const WORSHIP_PREVIEW_OFFLINE_DUTIES_KEY = "lvzion:worship-preview:offline-own-duties:v1";

type OfflineDuty = {
  assignmentId: string;
  serviceDate: string;
  localStartTime: string;
  serviceName: string;
  roleName: string;
};

/**
 * Write one actor's offline duties and record them as the current owner of
 * this device's offline-duties pointer, so WorshipOfflineDuties can resolve
 * the right actor even when it renders with no signed-in actor id of its own
 * (the service-worker offline fallback route).
 */
export function writeWorshipOfflineDuties(actorId: string, duties: OfflineDuty[]): void {
  window.localStorage.setItem(buildWorshipOfflineDutiesKey(actorId), JSON.stringify(duties.slice(0, 12)));
  window.localStorage.setItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY, actorId);
}

/** Remove one actor's offline duties together with the device owner pointer. */
export function clearWorshipOfflineDuties(actorId: string): void {
  window.localStorage.removeItem(buildWorshipOfflineDutiesKey(actorId));
  window.localStorage.removeItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY);
}

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const checkClass = "size-4 accent-[#6f2638]";
const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#cabca7] bg-white px-4 text-sm font-semibold disabled:opacity-60";

export function WorshipNotificationControl({
  localOnly = false,
  offlineDuties = [],
  actorId,
}: {
  localOnly?: boolean;
  offlineDuties?: OfflineDuty[];
  actorId?: string;
}) {
  const resolvedActorId = actorId ?? "anonymous";
  const [supported] = useState(() => typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window);
  const [enabled, setEnabled] = useState(false);
  const [preferences, setPreferences] = useState<WorshipMemberPreferences>(DEFAULT_WORSHIP_MEMBER_PREFERENCES);
  const [feedPath, setFeedPath] = useState("");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const saved = localOnly ? window.localStorage.getItem("lvzion:worship-preview:preferences") : null;
        const result = saved
          ? JSON.parse(saved) as WorshipMemberPreferences
          : localOnly
            ? DEFAULT_WORSHIP_MEMBER_PREFERENCES
            : await partnerFetch<WorshipMemberPreferences>("/api/worship/preferences");
        if (active) setPreferences(result);
        if (supported) {
          const registration = await navigator.serviceWorker.getRegistration("/");
          const subscription = await registration?.pushManager.getSubscription();
          if (active) setEnabled(Boolean(subscription) && result.alertsEnabled);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Settings could not be loaded.");
      } finally {
        if (active) setChecking(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [localOnly, supported]);

  async function savePreferences(next: WorshipMemberPreferences) {
    const saved = localOnly
      ? { ...next, updatedAt: new Date().toISOString() }
      : await partnerFetch<WorshipMemberPreferences>("/api/worship/preferences", {
          method: "PUT",
          body: JSON.stringify(next),
        });
    if (localOnly) window.localStorage.setItem("lvzion:worship-preview:preferences", JSON.stringify(saved));
    setPreferences(saved);
    if (localOnly) {
      if (saved.offlineOwnDutiesEnabled) {
        window.localStorage.setItem(WORSHIP_PREVIEW_OFFLINE_DUTIES_KEY, JSON.stringify(offlineDuties.slice(0, 12)));
      } else {
        window.localStorage.removeItem(WORSHIP_PREVIEW_OFFLINE_DUTIES_KEY);
      }
    } else if (saved.offlineOwnDutiesEnabled) {
      writeWorshipOfflineDuties(resolvedActorId, offlineDuties);
    } else {
      clearWorshipOfflineDuties(resolvedActorId);
    }
    return saved;
  }

  async function enable() {
    setBusy(true); setMessage(""); setError("");
    try {
      if (!localOnly) {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Notifications were not allowed on this device.");
        const { publicKey } = await partnerFetch<{ publicKey: string }>("/api/worship/push/config");
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(publicKey) });
        await partnerFetch("/api/worship/push/subscriptions", { method: "POST", body: JSON.stringify(subscription.toJSON()) });
      }
      await savePreferences({
        ...preferences,
        alertsEnabled: true,
        assignmentAlertsEnabled: true,
        timedRemindersEnabled: true,
        changeRequestUpdatesEnabled: true,
        reminderOffsetsMinutes: preferences.reminderOffsetsMinutes.length ? preferences.reminderOffsetsMinutes : [1440, 120],
      });
      setEnabled(true);
      setMessage("Alerts are on with assignment, request, 24-hour, and 2-hour updates.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Notifications could not be enabled.");
    } finally { setBusy(false); setChecking(false); }
  }

  async function disable() {
    setBusy(true); setMessage(""); setError("");
    try {
      if (!localOnly && supported) {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await partnerFetch("/api/worship/push/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
          await subscription.unsubscribe();
        }
      }
      await savePreferences({ ...preferences, alertsEnabled: false, assignmentAlertsEnabled: false, timedRemindersEnabled: false, changeRequestUpdatesEnabled: false });
      setEnabled(false); setMessage("Alerts are off.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Notifications could not be disabled.");
    } finally { setBusy(false); }
  }

  async function update(patch: Partial<WorshipMemberPreferences>) {
    setBusy(true); setMessage(""); setError("");
    try {
      await savePreferences({ ...preferences, ...patch });
      setMessage("Personal settings saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Settings could not be saved.");
    } finally { setBusy(false); }
  }

  async function createFeed() {
    setBusy(true); setMessage(""); setError("");
    try {
      const result = localOnly
        ? { path: "/api/worship/calendar-feed/preview-private-token" }
        : await partnerFetch<{ path: string }>("/api/worship/calendar-feed", { method: "POST" });
      setFeedPath(result.path);
      setPreferences((current) => {
        const next = { ...current, calendarFeedActive: true };
        if (localOnly) window.localStorage.setItem("lvzion:worship-preview:preferences", JSON.stringify(next));
        return next;
      });
      setMessage("Private calendar link created. Replacing it later immediately revokes this link.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The calendar link could not be created.");
    } finally { setBusy(false); }
  }

  async function revokeFeed() {
    setBusy(true); setMessage(""); setError("");
    try {
      if (!localOnly) await partnerFetch("/api/worship/calendar-feed", { method: "DELETE" });
      setFeedPath(""); setPreferences((current) => {
        const next = { ...current, calendarFeedActive: false };
        if (localOnly) window.localStorage.setItem("lvzion:worship-preview:preferences", JSON.stringify(next));
        return next;
      });
      setMessage("Private calendar link revoked.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The calendar link could not be revoked.");
    } finally { setBusy(false); }
  }

  async function sendTest() {
    setBusy(true); setMessage(""); setError("");
    try {
      if (!localOnly) await partnerFetch("/api/worship/push/test", { method: "POST" });
      setMessage("Test alert queued for this account only.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The test alert could not be sent.");
    } finally { setBusy(false); }
  }

  const absoluteFeed = feedPath && typeof window !== "undefined" ? `${window.location.origin}${feedPath}` : "";
  return <div className="space-y-5">
    <section className="space-y-3">
      <div><p className="font-semibold">Private alerts</p><p className="mt-1 flex gap-2 text-sm leading-6 text-[#505a63]"><ShieldCheck className="mt-1 size-4 shrink-0" />Lock screens show only “LV Zion update.” Details remain inside the signed-in app.</p></div>
      {supported || localOnly ? <button type="button" disabled={busy || checking} onClick={() => void (enabled ? disable() : enable())} className={actionClass}>{busy || checking ? <LoaderCircle className="size-4 animate-spin" /> : enabled ? <BellOff className="size-4" /> : <Bell className="size-4" />}{enabled ? "Turn off alerts" : "Turn on alerts"}</button> : <p className="text-sm">Alerts are not supported by this browser.</p>}
      {preferences.alertsEnabled ? <fieldset className="grid gap-2 rounded-xl border border-[#ddd2c2] bg-white/70 p-3 text-sm"><legend className="px-1 font-semibold">Alert categories</legend>
        <label className="flex items-center gap-2"><input className={checkClass} type="checkbox" checked={preferences.assignmentAlertsEnabled} disabled={busy} onChange={(event) => void update({ assignmentAlertsEnabled: event.target.checked })} />Assignments published or changed</label>
        <label className="flex items-center gap-2"><input className={checkClass} type="checkbox" checked={preferences.timedRemindersEnabled} disabled={busy} onChange={(event) => void update({ timedRemindersEnabled: event.target.checked })} />Timed duty reminders</label>
        <label className="flex items-center gap-2"><input className={checkClass} type="checkbox" checked={preferences.changeRequestUpdatesEnabled} disabled={busy} onChange={(event) => void update({ changeRequestUpdatesEnabled: event.target.checked })} />Change-request updates</label>
        {preferences.timedRemindersEnabled ? <label className="mt-2 font-semibold">Reminder timing<select className="mt-1 min-h-11 w-full rounded-lg border border-[#cabca7] bg-white px-3" value={preferences.reminderOffsetsMinutes.join(",")} onChange={(event) => void update({ reminderOffsetsMinutes: event.target.value.split(",").map(Number) })}><option value="1440,120">24 hours and 2 hours early</option><option value="2880,120">48 hours and 2 hours early</option><option value="1440">24 hours early</option><option value="120">2 hours early</option></select></label> : null}
        <button type="button" className={actionClass} disabled={busy} onClick={() => void sendTest()}><Send className="size-4" />Send test alert</button>
      </fieldset> : null}
    </section>

    <section className="space-y-3 border-t border-[#ddd2c2] pt-4"><div className="flex items-center gap-2 font-semibold"><CalendarDays className="size-5 text-[#6f2638]" />Private calendar</div><p className="text-sm leading-6 text-[#505a63]">Contains only the service label, date/time, and your own role.</p>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void createFeed()} className={actionClass}>{preferences.calendarFeedActive ? "Replace private link" : "Create private link"}</button>{preferences.calendarFeedActive ? <button type="button" disabled={busy} onClick={() => void revokeFeed()} className={actionClass}>Revoke</button> : null}<a href="/api/worship/calendar-export" className={actionClass}><Download className="size-4" />Download .ics</a></div>
      {absoluteFeed ? <div><label className="text-sm font-semibold">Copy this link now<input readOnly value={absoluteFeed} className="mt-1 w-full rounded-lg border border-[#cabca7] bg-white px-3 py-2 text-xs" onFocus={(event) => event.currentTarget.select()} /></label><p className="mt-1 text-xs text-[#5e6670]">For privacy, the app will not show this secret again.</p></div> : null}
    </section>

    <section className="border-t border-[#ddd2c2] pt-4"><label className="flex items-start gap-3"><input className={`${checkClass} mt-1`} type="checkbox" checked={preferences.offlineOwnDutiesEnabled} disabled={busy} onChange={(event) => void update({ offlineOwnDutiesEnabled: event.target.checked })} /><span><strong className="block">Keep my next duties available offline</strong><span className="mt-1 block text-sm leading-6 text-[#505a63]">Stores only a bounded list of your next duties in this browser and clears it when you sign out.</span></span></label></section>
    {message ? <p role="status" className="flex items-center gap-2 rounded-xl bg-[#eef7ee] p-3 text-sm text-[#315b48]"><CheckCircle2 className="size-4" />{message}</p> : null}
    {error ? <p role="alert" className="rounded-xl bg-[#fff1ee] p-3 text-sm text-[#862f22]">{error}</p> : null}
  </div>;
}
