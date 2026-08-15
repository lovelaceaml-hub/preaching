"use client";

import { DoorOpen, RefreshCw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import type { RoomCoordinatorLiveProjection } from "@/lib/rooms/types";
import { useOnline } from "@/lib/use-online";

import styles from "./design/rooms-directions.module.css";

type Freshness = "live" | "stale" | "offline" | "reconnecting";

function timeLabel(value: string): string {
  const [hourText, minute] = value.split(":");
  const hour = Number(hourText);
  return `${hour % 12 || 12}:${minute} ${hour >= 12 ? "PM" : "AM"}`;
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function statusLabel(freshness: Freshness): string {
  if (freshness === "live") return "Verified schedule";
  if (freshness === "offline") return "Offline · last verified";
  if (freshness === "reconnecting") return "Reconnecting";
  return "Stale · verify before acting";
}

/** Read-only coordinator projection. Mutations remain on the existing manager route. */
export function RoomsCoordinatorBoard({
  initialSnapshot,
  initialVerified = true,
}: {
  initialSnapshot: RoomCoordinatorLiveProjection;
  initialVerified?: boolean;
}) {
  const online = useOnline();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [freshness, setFreshness] = useState<Freshness>(() => initialVerified ? (online ? "live" : "offline") : (online ? "stale" : "offline"));
  const [lastVerifiedAt, setLastVerifiedAt] = useState<number | null>(() => initialVerified ? Date.now() : null);
  const pollInFlight = useRef<Promise<void> | null>(null);

  const refresh = useCallback(() => {
    if (pollInFlight.current) return pollInFlight.current;
    const work = (async () => {
      if (!navigator.onLine) {
        setFreshness("offline");
        throw new Error("The coordinator schedule is offline. The last verified board remains visible.");
      }
      const next = await partnerFetch<RoomCoordinatorLiveProjection>(
        `/api/rooms/coordinator-live?date=${encodeURIComponent(snapshot.date)}`,
      );
      setSnapshot(next);
      setLastVerifiedAt(Date.now());
      setFreshness("live");
    })().catch(() => {
      setFreshness(online ? "stale" : "offline");
    });
    const tracked = work.finally(() => {
      if (pollInFlight.current === tracked) pollInFlight.current = null;
    });
    pollInFlight.current = tracked;
    return tracked;
  }, [online, snapshot.date]);

  useEffect(() => {
    const timer = window.setInterval(() => { void refresh(); }, 8_000);
    const handleOnline = () => {
      setFreshness("reconnecting");
      void refresh();
    };
    const handleOffline = () => setFreshness("offline");
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (lastVerifiedAt && Date.now() - lastVerifiedAt > 15_000) {
        setFreshness((current) => current === "live" ? "stale" : current);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [lastVerifiedAt]);

  return (
    <div className={styles.prototypeCanvas} data-coordinator-board data-freshness={freshness}>
      <a className={styles.skipLink} href="#rooms-coordinator-main">Skip to coordinator schedule</a>
      <div className={styles.prototypeShell}>
        <header className={styles.moduleHeader}>
          <Link href="/rooms" aria-label="Study Rooms schedule">
            <span className={styles.moduleMark} aria-hidden="true"><DoorOpen /></span>
            <span><small>LV Zion</small><strong>Study Rooms</strong></span>
          </Link>
          <div className={styles.headerContext}>
            <span role="status" aria-live="polite">{statusLabel(freshness)}</span>
            {snapshot.lastUpdatedAt ? <span>Data updated {new Date(snapshot.lastUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> : null}
            {lastVerifiedAt ? <span>Last verified {new Date(lastVerifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> : null}
            <button type="button" onClick={() => void refresh()} aria-label="Refresh coordinator schedule"><RefreshCw aria-hidden="true" /> Refresh</button>
          </div>
        </header>
        <main id="rooms-coordinator-main" style={{ padding: "42px max(4vw, 40px)" }}>
          <div className={styles.manageState}>
            <aside>
              <p className={styles.galleryKicker}>ROOMS COORDINATOR · READ ONLY</p>
              <h1>
                {freshness === "live"
                  ? "Today’s schedule, verified."
                  : freshness === "offline"
                    ? "Today’s schedule is offline."
                    : freshness === "reconnecting"
                      ? "Reconnecting to today’s schedule."
                      : "Today’s schedule needs verification."}
              </h1>
              <span>{dateLabel(snapshot.date)} · the board refreshes every 8 seconds. {freshness === "live" ? "Use the existing coordinator workflow for changes." : "Wait for a verified refresh before acting."}</span>
              <div className={styles.coordinatorNote} style={{ marginTop: 24 }}>
                <ShieldCheck aria-hidden="true" />
                <strong>Privacy-safe operations</strong>
                <span>This board is limited to authorized coordinators. Public and member views never receive names, purposes, or private notes.</span>
              </div>
            </aside>
            <section aria-labelledby="rooms-coordinator-schedule-title">
              <header>
                <h2 id="rooms-coordinator-schedule-title">Reservations</h2>
                <span>{snapshot.reservations.length} scheduled</span>
              </header>
              {snapshot.reservations.length ? snapshot.reservations.map((reservation) => (
                <article key={reservation.id}>
                  <time dateTime={`${reservation.date}T${reservation.start}`}>{timeLabel(reservation.start)}–{timeLabel(reservation.end)}</time>
                  <div>
                    <strong>{reservation.displayName || "Member reservation"}</strong>
                  <span>{reservation.allocations.map((allocation) => allocation.label).join(" · ")} · {reservation.purposeLabel}</span>
                  </div>
                  <span>{reservation.status === "confirmed" ? "Confirmed" : reservation.status === "pending_legacy" ? "Pending review" : reservation.status}</span>
                </article>
              )) : <p>No reservations are scheduled for this service day.</p>}
            </section>
            <aside className={styles.coordinatorNote}>
              <ShieldCheck aria-hidden="true" />
              <strong>Freshness matters</strong>
              <span>{freshness === "live" ? "The schedule and verification timestamp are current." : "This board is not current. Wait for a verified refresh before acting."}</span>
            </aside>
          </div>
        </main>
      </div>
    </div>
  );
}
