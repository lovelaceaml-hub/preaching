import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  applyBackfill,
  applySung,
  applyUndo,
  backfillServiceId,
  countedSongIds,
  recompute,
  removeHistoryEntry,
  serviceIdFor,
  totalDuration,
  type SongStatsMap,
} from "./song-lib";

/**
 * The port in song-lib.ts has to behave exactly like the JavaScript the Signal
 * ingest daemon and the Firebase app both run, because from Section 9 the two
 * write the same history from different processes. So the interesting tests
 * here are not "does this function do what I think" — they are "does this
 * function agree with the file that is still in charge".
 *
 * The original lives outside this repository, in the worship-duty-app checkout.
 * When it is missing (CI, a fresh clone) the agreement suite is skipped and the
 * behavioural tests below still run, so the file is never a hard dependency.
 */
// WORSHIP_DUTY_APP_ROOT points at another checkout (GitHub Actions checks the
// worship-duty-app repository out next to this one); the Mac path is the default.
const ORIGINAL_PATH = process.env.WORSHIP_DUTY_APP_ROOT
  ? join(process.env.WORSHIP_DUTY_APP_ROOT, "song-lib.js")
  : "/Users/anthony/Projects/worship-duty-app/song-lib.js";
const originalAvailable = existsSync(ORIGINAL_PATH);

type OriginalApi = {
  serviceIdFor: (date: string, label: string) => string;
  recompute: (history: unknown[]) => { timesSung: number; lastSung: string | null };
  applySung: (
    statsMap: unknown,
    setlist: unknown,
    options?: unknown,
  ) => { changed: Record<string, unknown>; removed: string[] };
  applyUndo: (
    statsMap: unknown,
    setlist: unknown,
  ) => { changed: Record<string, unknown>; removed: string[] };
  backfillServiceId: (date: string, songId: string) => string;
  applyBackfill: (
    statsMap: unknown,
    songId: string,
    date: string,
    options?: unknown,
  ) => unknown;
  removeHistoryEntry: (
    statsMap: unknown,
    songId: string,
    service: string,
  ) => { changed: unknown; removed: boolean };
  totalDuration: (songIds: readonly string[], songById: unknown) => number;
  countedSongIds: (setlist: unknown) => string[];
};

const original: OriginalApi | null = originalAvailable
  ? (createRequire(import.meta.url)(ORIGINAL_PATH) as OriginalApi)
  : null;

const MARKED_AT = 1_785_000_000_000;

function statsFixture(): SongStatsMap {
  return {
    "001": {
      songId: "001",
      timesSung: 2,
      lastSung: "2026-06-13",
      history: [
        { date: "2026-04-04", service: "2026-04-04_afternoon", by: "First Presider", markedAt: 1 },
        { date: "2026-06-13", service: "2026-06-13_morning", by: "Second Presider", markedAt: 2 },
      ],
    },
    "097": {
      songId: "097",
      timesSung: 1,
      lastSung: "2026-03-07",
      history: [
        {
          date: "2026-03-07",
          service: "backfill-2026-03-07-097",
          by: "Backfill Log",
          markedAt: 3,
          backfilled: true,
        },
      ],
    },
  };
}

const SETLIST = {
  id: "2026-07-25_morning",
  date: "2026-07-25",
  // Deliberately repeats a song and names a Glory and a Thanks song, because
  // two live setlists do exactly this.
  songs: ["001", "269", "001", "097"],
  glorySong: "001",
  thanksSong: "097",
};

describe("serviceIdFor", () => {
  it("builds the slug that keys every existing setlist document", () => {
    expect(serviceIdFor("2026-08-03", "Morning")).toBe("2026-08-03_morning");
    expect(serviceIdFor("2026-05-20", "Early Morning")).toBe("2026-05-20_early-morning");
    expect(serviceIdFor("2026-04-01", "Commemoration")).toBe("2026-04-01_commemoration");
  });

  it("collapses every run of non-alphanumerics to a single hyphen", () => {
    expect(serviceIdFor("2026-01-01", "Early   Morning!!")).toBe("2026-01-01_early-morning-");
  });

  it("survives a missing label rather than throwing", () => {
    expect(serviceIdFor("2026-01-01", "")).toBe("2026-01-01_");
  });
});

describe("recompute", () => {
  it("counts entries and takes the latest date as an ISO string comparison", () => {
    expect(
      recompute([
        { date: "2026-06-13", service: "a", by: "", markedAt: 1 },
        { date: "2026-04-04", service: "b", by: "", markedAt: 2 },
      ]),
    ).toEqual({ timesSung: 2, lastSung: "2026-06-13" });
  });

  it("reports no last-sung date for an empty history", () => {
    expect(recompute([])).toEqual({ timesSung: 0, lastSung: null });
  });
});

describe("applySung", () => {
  it("records one entry per song even when a setlist lists that song twice", () => {
    const result = applySung(statsFixture(), SETLIST, { by: "Third Presider", markedAt: MARKED_AT });
    expect(result.changed["001"]?.timesSung).toBe(3);
    expect(
      result.changed["001"]?.history.filter((entry) => entry.service === SETLIST.id),
    ).toHaveLength(1);
    expect(result.changed["269"]?.timesSung).toBe(1);
    expect(result.removed).toEqual([]);
  });

  it("is idempotent for a service already recorded", () => {
    const stats = statsFixture();
    const first = applySung(stats, SETLIST, { by: "Third Presider", markedAt: MARKED_AT });
    const merged: SongStatsMap = { ...stats, ...first.changed };
    const second = applySung(merged, SETLIST, { by: "Third Presider", markedAt: MARKED_AT + 1 });
    expect(second.changed).toEqual({});
  });
});

describe("applyUndo", () => {
  it("keeps a song whose history still has entries and removes one left empty", () => {
    const stats = statsFixture();
    const applied = applySung(stats, SETLIST, { by: "Third Presider", markedAt: MARKED_AT });
    const merged: SongStatsMap = { ...stats, ...applied.changed };
    const undone = applyUndo(merged, SETLIST);
    expect(undone.changed["001"]?.timesSung).toBe(2);
    expect(undone.removed).toContain("269");
  });

  it("does nothing for a setlist that was never marked sung", () => {
    expect(applyUndo(statsFixture(), SETLIST)).toEqual({ changed: {}, removed: [] });
  });
});

describe("applyBackfill and removeHistoryEntry", () => {
  it("uses one synthetic key per song and date, so re-backfilling is a no-op", () => {
    expect(backfillServiceId("2026-03-07", "097")).toBe("backfill-2026-03-07-097");
    expect(applyBackfill(statsFixture(), "097", "2026-03-07")).toBeNull();
    const added = applyBackfill(statsFixture(), "097", "2026-03-08");
    expect(added?.timesSung).toBe(2);
    expect(added?.history.at(-1)?.backfilled).toBe(true);
  });

  it("signals a deletion when the last entry is removed", () => {
    expect(removeHistoryEntry(statsFixture(), "097", "backfill-2026-03-07-097")).toEqual({
      changed: null,
      removed: true,
    });
    expect(removeHistoryEntry(statsFixture(), "001", "nope")).toEqual({
      changed: null,
      removed: false,
    });
  });
});

describe("duration helpers", () => {
  const catalog = {
    "001": { id: "001", number: "001", category: "Festival", title: "A", durationSec: 124 },
    "269": { id: "269", number: "269", category: "Glory", title: "B", durationSec: 100 },
  };

  it("ignores songs missing from the catalog rather than failing", () => {
    expect(totalDuration(["001", "269", "appx-52"], catalog)).toBe(224);
  });

  it("excludes the Glory and Thanks songs from the counted list", () => {
    expect(countedSongIds(SETLIST)).toEqual(["269"]);
  });
});

describe.skipIf(!original)("agreement with the JavaScript song-lib the Signal daemon runs", () => {
  it("produces identical service ids", () => {
    const cases: Array<[string, string]> = [
      ["2026-08-03", "Morning"],
      ["2026-05-20", "Early Morning"],
      ["2026-04-01", "Commemoration"],
      ["2026-01-01", "Early   Morning!!"],
      ["2026-01-01", ""],
      ["2026-12-31", "Heavenly Parent's Day"],
    ];
    for (const [date, label] of cases) {
      expect(serviceIdFor(date, label)).toBe(original!.serviceIdFor(date, label));
    }
  });

  it("produces identical mark-sung, undo and backfill results", () => {
    const options = { by: "Third Presider", markedAt: MARKED_AT };
    expect(JSON.parse(JSON.stringify(applySung(statsFixture(), SETLIST, options)))).toEqual(
      JSON.parse(JSON.stringify(original!.applySung(statsFixture(), SETLIST, options))),
    );

    const stats = statsFixture();
    const applied = applySung(stats, SETLIST, options);
    const merged = { ...stats, ...applied.changed };
    expect(JSON.parse(JSON.stringify(applyUndo(merged, SETLIST)))).toEqual(
      JSON.parse(JSON.stringify(original!.applyUndo(merged, SETLIST))),
    );

    expect(backfillServiceId("2026-03-07", "097")).toBe(
      original!.backfillServiceId("2026-03-07", "097"),
    );
    expect(JSON.parse(JSON.stringify(applyBackfill(statsFixture(), "097", "2026-03-08", options)))).toEqual(
      JSON.parse(JSON.stringify(original!.applyBackfill(statsFixture(), "097", "2026-03-08", options))),
    );
    expect(applyBackfill(statsFixture(), "097", "2026-03-07", options)).toEqual(
      original!.applyBackfill(statsFixture(), "097", "2026-03-07", options),
    );
  });

  it("produces identical counters, removals and totals", () => {
    const history = statsFixture()["001"].history;
    expect(recompute(history)).toEqual(original!.recompute([...history]));
    expect(removeHistoryEntry(statsFixture(), "001", "2026-04-04_afternoon")).toEqual(
      original!.removeHistoryEntry(statsFixture(), "001", "2026-04-04_afternoon"),
    );
    const catalog = {
      "001": { id: "001", number: "001", category: "Festival", title: "A", durationSec: 124 },
    };
    expect(totalDuration(["001", "nope"], catalog)).toBe(
      original!.totalDuration(["001", "nope"], catalog),
    );
    expect(countedSongIds(SETLIST)).toEqual(original!.countedSongIds(SETLIST));
  });
});
