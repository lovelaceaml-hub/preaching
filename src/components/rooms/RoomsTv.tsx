"use client";

import { DoorOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOnline } from "@/lib/use-online";

import styles from "./rooms-tv.module.css";

type PublicReservation = {
  unitId: string;
  start: string;
  end: string;
  name: string;
  purpose: string;
};

type TvSnapshot = {
  date: string;
  reservations: PublicReservation[];
};

type CacheEntry = {
  etag: string | null;
  savedAt: number;
  snapshot: TvSnapshot;
};

const UNIT_IDS = ["room-1", "room-2", "room-3", "room-4"];
const REFRESH_MS = 15_000;
const STALE_AFTER_MS = 5 * REFRESH_MS;

function minutes(value: string): number {
  const [hours, minute] = value.split(":").map(Number);
  return hours * 60 + minute;
}

function percentage(value: number, start: number, end: number): number {
  return Math.max(0, Math.min(100, ((value - start) / (end - start)) * 100));
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function compactDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function timeLabel(value: string): string {
  const total = minutes(value);
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function losAngelesNow(): { date: string; minutes: number; label: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const hours = Number(value("hour"));
  const minute = Number(value("minute"));
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    minutes: hours * 60 + minute,
    label: timeLabel(`${String(hours).padStart(2, "0")}:${String(minute).padStart(2, "0")}`),
  };
}

function serviceBlocks(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay() === 6
    ? [
        { start: 540, end: 600, label: "Morning service" },
        { start: 900, end: 960, label: "Afternoon service" },
        { start: 1200, end: 1260, label: "Evening service" },
      ]
    : [{ start: 1200, end: 1260, label: "Evening service" }];
}

function cacheKey(date: string): string {
  return `lv-zion-public-rooms-tv:v1:${date}`;
}

function readCache(date: string): CacheEntry | null {
  try {
    const raw = window.localStorage.getItem(cacheKey(date));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry;
    return parsed?.snapshot?.date === date && Array.isArray(parsed.snapshot.reservations)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeCache(entry: CacheEntry): void {
  try {
    window.localStorage.setItem(cacheKey(entry.snapshot.date), JSON.stringify(entry));
  } catch {
    // The live display still works when storage is blocked or full.
  }
}

export function RoomsTv({
  eligibleDates,
  endpoint = "/api/rooms/tv",
}: {
  eligibleDates: string[];
  /**
   * Where the board reads its day from. LV Zion's own reservations come from
   * `/api/rooms/tv`; while public demo mode is on, the lobby screen reads the
   * same published Firebase feed the rest of the public Rooms pages use, so the
   * wall display and the phone page can never disagree.
   */
  endpoint?: string;
}) {
  const [selectedDate, setSelectedDate] = useState(eligibleDates[0]);
  const [snapshot, setSnapshot] = useState<TvSnapshot>({ date: eligibleDates[0], reservations: [] });
  const [etag, setEtag] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [notice, setNotice] = useState("Opening the live Study Rooms display…");
  const online = useOnline();
  const [live, setLive] = useState(false);
  // The server's definitive answer that the selected day has left the
  // upcoming window. It must never be confused with a connectivity failure:
  // a closed date shows every room as Closed on an empty timeline, never the
  // stale cached board from before it closed.
  const [dateClosed, setDateClosed] = useState(false);
  const [now, setNow] = useState(losAngelesNow);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const selectedDateRef = useRef(eligibleDates[0]);

  const refresh = useCallback(async (date: string, currentEtag: string | null) => {
    try {
      const response = await fetch(`${endpoint}?date=${encodeURIComponent(date)}`, {
        cache: "no-store",
        headers: currentEtag ? { "If-None-Match": currentEtag } : undefined,
      });
      if (response.status === 304) {
        if (selectedDateRef.current !== date) return;
        setLastUpdated(Date.now());
        setNotice("");
        setLive(true);
        return;
      }
      const payload = await response.json() as TvSnapshot | { error?: { code?: string; message?: string } };
      if (!response.ok || !("reservations" in payload)) {
        // A closed date is the server's definitive answer, not a connectivity
        // failure. It must never fall back to a cached board from before the
        // date closed, which could still show it as open or reserved.
        if ("error" in payload && payload.error?.code === "date_closed") {
          if (selectedDateRef.current !== date) return;
          setSnapshot({ date, reservations: [] });
          setEtag(null);
          setDateClosed(true);
          setLastUpdated(Date.now());
          setNotice("Study Rooms are closed on this date.");
          setLive(true);
          return;
        }
        throw new Error("error" in payload && payload.error?.message ? payload.error.message : "The live schedule is unavailable.");
      }
      if (payload.date !== date) throw new Error("The live schedule returned the wrong day.");
      if (selectedDateRef.current !== date) return;
      const nextEtag = response.headers.get("ETag");
      const savedAt = Date.now();
      setSnapshot(payload);
      setEtag(nextEtag);
      setDateClosed(false);
      setLastUpdated(savedAt);
      setNotice("");
      setLive(true);
      writeCache({ etag: nextEtag, savedAt, snapshot: payload });
    } catch (error) {
      if (selectedDateRef.current !== date) return;
      setLive(false);
      const cached = readCache(date);
      if (cached) {
        setSnapshot(cached.snapshot);
        setEtag(cached.etag);
        setDateClosed(false);
        setLastUpdated(cached.savedAt);
        setNotice("Showing the last verified lobby schedule while the connection returns.");
      } else {
        setNotice(error instanceof Error ? error.message : "The live schedule is unavailable.");
      }
    }
  }, [endpoint]);

  function chooseDate(date: string) {
    selectedDateRef.current = date;
    setSelectedDate(date);
    const cached = readCache(date);
    setSnapshot(cached?.snapshot ?? { date, reservations: [] });
    setEtag(cached?.etag ?? null);
    setDateClosed(false);
    setLastUpdated(cached?.savedAt ?? null);
    setLive(false);
    setNotice(cached ? "Showing the last verified lobby schedule while the live day loads." : "Opening the live Study Rooms display…");
  }

  useEffect(() => {
    let cancelled = false;
    window.queueMicrotask(() => {
      if (cancelled) return;
      const cached = readCache(selectedDate);
      if (cached) {
        setSnapshot(cached.snapshot);
        setEtag(cached.etag);
        setLastUpdated(cached.savedAt);
      }
      void refresh(selectedDate, cached?.etag ?? null);
    });
    return () => { cancelled = true; };
  }, [refresh, selectedDate]);

  useEffect(() => {
    const scheduleTimer = window.setInterval(() => void refresh(selectedDate, etag), REFRESH_MS);
    const clockTimer = window.setInterval(() => {
      setNow(losAngelesNow());
      setNowMs(Date.now());
    }, 60_000);
    // `useOnline` reports the connection; these only move the board's own
    // liveness and notice with it.
    const handleOnline = () => {
      void refresh(selectedDate, etag);
    };
    const handleOffline = () => {
      setLive(false);
      setNotice("Showing the last verified lobby schedule while the connection returns.");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.clearInterval(scheduleTimer);
      window.clearInterval(clockTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [eligibleDates, etag, refresh, selectedDate]);

  const saturday = new Date(`${selectedDate}T12:00:00Z`).getUTCDay() === 6;
  const timelineStart = saturday ? 540 : 600;
  const timelineEnd = 1380;
  const ticks = useMemo(() => {
    const values: number[] = [];
    for (let value = timelineStart; value <= timelineEnd; value += 120) values.push(value);
    if (values.at(-1) !== timelineEnd) values.push(timelineEnd);
    return values;
  }, [timelineStart]);
  const currentPosition = now.date === selectedDate && now.minutes >= timelineStart && now.minutes <= timelineEnd
    ? percentage(now.minutes, timelineStart, timelineEnd)
    : null;
  const isCacheStale = Boolean(lastUpdated && nowMs - lastUpdated > STALE_AFTER_MS);
  const visibleReservations = dateClosed || isCacheStale || snapshot.date !== selectedDate ? [] : snapshot.reservations;
  const isReconnecting = !online || !live || isCacheStale;

  return (
    <div className={styles.canvas}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.mark} aria-hidden="true"><DoorOpen /></span>
          <span><small>LV Zion</small><strong>Study Rooms</strong></span>
        </div>
        <nav className={styles.datePicker} aria-label="Eligible lobby day">
          {eligibleDates.map((date) => <button key={date} type="button" aria-pressed={selectedDate === date} onClick={() => chooseDate(date)}>{compactDate(date)}</button>)}
        </nav>
        <div className={styles.connection} role="status" aria-live="polite">
          <strong>{isReconnecting ? "Reconnecting" : "Live lobby schedule"}</strong>
          <span>{lastUpdated ? `Verified ${new Date(lastUpdated).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Checking now"}</span>
        </div>
      </header>

      <main className={styles.main}>
        {notice ? <div className={styles.notice} role="status">{notice}</div> : null}
        <section className={styles.intro}>
          <div><p>{dateLabel(selectedDate)}</p><h1>Study Rooms at a glance.</h1></div>
          <span>Names are abbreviated for the lobby. Purposes, notes, whiteboards, TVs, and management details stay private.</span>
        </section>

        <section className={styles.summaryGrid} aria-label="Current and next room use">
          {UNIT_IDS.map((unitId, index) => {
            const roomReservations = visibleReservations.filter((item) => item.unitId === unitId);
            const current = now.date === selectedDate
              ? roomReservations.find((item) => minutes(item.start) <= now.minutes && minutes(item.end) > now.minutes)
              : undefined;
            const next = roomReservations.find((item) => now.date !== selectedDate || minutes(item.start) > now.minutes);
            const item = current ?? next;
            const status = dateClosed ? "Closed" : isCacheStale ? "Unknown" : current ? "In use" : item ? "Next" : "Open";
            return (
              <article className={styles.summaryCard} key={unitId}>
                <header><strong>Study Room {index + 1}</strong><span>{status}</span></header>
                <p>{item ? item.name : "No reservation"}</p>
                <small>{item ? [`${timeLabel(item.start)}–${timeLabel(item.end)}`, item.purpose].filter(Boolean).join(" · ") : "Available on the board below"}</small>
              </article>
            );
          })}
        </section>

        <section className={styles.board} aria-labelledby="tv-board-title">
          <header className={styles.boardHeader}><div><p>{timeLabel(`${String(Math.floor(timelineStart / 60)).padStart(2, "0")}:00`)}–11:00 PM</p><h2 id="tv-board-title">Four-room timeline</h2></div><span>{currentPosition === null ? "Selected-day schedule" : `Now · ${now.label}`}</span></header>
          <div className={styles.timeline}>
            <div className={styles.axis}><span /><div className={styles.axisTrack}>{ticks.map((tick) => <span className={styles.tick} key={tick} style={{ left: `${percentage(tick, timelineStart, timelineEnd)}%` }}>{timeLabel(`${String(Math.floor(tick / 60)).padStart(2, "0")}:00`).replace(":00", "")}</span>)}</div></div>
            {UNIT_IDS.map((unitId, index) => (
              <div className={styles.lane} key={unitId}>
                <div className={styles.laneLabel}>Study Room {index + 1}</div>
                <div className={styles.laneTrack}>
                  {ticks.map((tick) => <span aria-hidden="true" className={styles.gridLine} key={tick} style={{ left: `${percentage(tick, timelineStart, timelineEnd)}%` }} />)}
                  {visibleReservations.filter((item) => item.unitId === unitId).map((reservation) => {
                    const left = percentage(minutes(reservation.start), timelineStart, timelineEnd);
                    const right = percentage(minutes(reservation.end), timelineStart, timelineEnd);
                    return <div className={styles.reservation} key={`${unitId}-${reservation.start}-${reservation.end}-${reservation.name}`} style={{ left: `${left}%`, width: `${Math.max(.5, right - left)}%` }} title={[reservation.name, reservation.purpose, `${timeLabel(reservation.start)}–${timeLabel(reservation.end)}`].filter(Boolean).join(" · ")}><strong>{reservation.name}</strong>{reservation.purpose ? <span>{reservation.purpose}</span> : null}</div>;
                  })}
                </div>
              </div>
            ))}
            <div className={styles.timelineOverlay}>
              {serviceBlocks(selectedDate).map((block) => <div className={styles.serviceBand} key={block.label} style={{ left: `${percentage(block.start, timelineStart, timelineEnd)}%`, width: `${percentage(block.end, timelineStart, timelineEnd) - percentage(block.start, timelineStart, timelineEnd)}%` }}><span>{block.label}</span></div>)}
              {currentPosition !== null ? <div className={styles.currentMarker} aria-label={`Current time ${now.label}`} style={{ left: `${currentPosition}%` }} /> : null}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
