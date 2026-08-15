"use client";

import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";

import styles from "./design/rooms-unified-prototype.module.css";

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const binary = window.atob(normalized);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Module-scoped Rooms consent. Disabling it revokes only the server Rooms row. */
export function RoomsPushControl() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Study Rooms alerts are off.");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) return;
      const status = await partnerFetch<{ subscribed: boolean }>("/api/rooms/push/subscriptions", {
        method: "POST",
        body: JSON.stringify({ action: "status", endpoint: subscription.endpoint }),
      });
      if (!cancelled && status.subscribed) {
        setEnabled(true);
        setMessage("This browser is ready for Study Rooms alerts.");
      }
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  async function enable() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setMessage("This browser does not support Study Rooms alerts.");
      return;
    }
    setBusy(true);
    try {
      const permission = Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
      if (permission !== "granted") {
        setMessage("Browser permission was not granted.");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      const configResponse = await fetch("/api/rooms/push/config", { cache: "no-store" });
      if (!configResponse.ok) throw new Error("Study Rooms alerts are not available yet.");
      const config = await configResponse.json() as { publicKey?: string };
      if (!config.publicKey) throw new Error("Study Rooms alerts are not available yet.");
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(config.publicKey) as unknown as BufferSource,
      });
      await partnerFetch("/api/rooms/push/subscriptions", {
        method: "POST",
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      setEnabled(true);
      setMessage("Study Rooms alerts are on. Lock screens show only a generic LV Zion update.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Study Rooms alerts could not be enabled.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await partnerFetch("/api/rooms/push/subscriptions", {
          method: "DELETE",
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
      }
      // Do not call subscription.unsubscribe(): the browser subscription may
      // also be opted into Worship, which is a separate server-owned module.
      setEnabled(false);
      setMessage("Study Rooms alerts are off. Worship alerts, if enabled, are unchanged.");
    } catch {
      setMessage("Study Rooms alerts could not be turned off.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className={styles.secondaryButton} onClick={() => void (enabled ? disable() : enable())} disabled={busy}>
        {enabled ? <BellOff aria-hidden="true" /> : <Bell aria-hidden="true" />}
        {busy ? "Saving alerts…" : enabled ? "Turn off Rooms alerts" : "Turn on Rooms alerts"}
      </button>
      <small>{message}</small>
    </div>
  );
}
