"use client";

import { Bell, BellOff, CheckCircle2, LoaderCircle, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import styles from "@/components/worship/design/worship-directions.module.css";

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function WorshipNotificationControl() {
  const [supported] = useState(
    () =>
      typeof window !== "undefined" &&
      "Notification" in window &&
      "serviceWorker" in navigator &&
      "PushManager" in window,
  );
  const [enabled, setEnabled] = useState(false);
  const [checking, setChecking] = useState(supported);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!supported) return () => {
      active = false;
    };
    navigator.serviceWorker
      .getRegistration("/")
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => {
        if (active) setEnabled(Boolean(subscription));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [supported]);

  async function enable() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Notifications were not allowed on this device.");
      }
      const { publicKey } = await partnerFetch<{ publicKey: string }>(
        "/api/worship/push/config",
      );
      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(publicKey),
        }));
      await partnerFetch("/api/worship/push/subscriptions", {
        method: "POST",
        body: JSON.stringify(subscription.toJSON()),
      });
      setEnabled(true);
      setMessage("Private alerts are on.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Notifications could not be enabled.",
      );
    } finally {
      setBusy(false);
      setChecking(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await partnerFetch("/api/worship/push/subscriptions", {
          method: "DELETE",
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setEnabled(false);
      setMessage("Private alerts are off.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Notifications could not be disabled.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.notificationControl}>
      <div>
        <p>Private alerts</p>
        <h3>{enabled ? "Alerts are on" : "Know when the schedule changes"}</h3>
        <span>
          <ShieldCheck aria-hidden="true" />
          Lock screens show only “LV Zion update.” Duty details appear after
          you open the signed-in app.
        </span>
      </div>
      {supported ? (
        <button
          type="button"
          disabled={busy || checking}
          onClick={() => void (enabled ? disable() : enable())}
        >
          {busy || checking ? (
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
          ) : enabled ? (
            <BellOff aria-hidden="true" />
          ) : (
            <Bell aria-hidden="true" />
          )}
          {enabled ? "Turn off alerts" : "Turn on private alerts"}
        </button>
      ) : (
        <span>Alerts are not supported by this browser.</span>
      )}
      {message ? (
        <p role="status" className={styles.inlineSuccess}>
          <CheckCircle2 aria-hidden="true" />
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className={styles.inlineError}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
