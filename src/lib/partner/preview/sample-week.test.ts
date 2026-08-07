import { describe, expect, it } from "vitest";

import { sampleWeek } from "./sample-week";

/**
 * The public Preaching demo used to hard-code "July 20–23" in five places. By
 * August it was inviting the congregation to prepare a week that had already
 * passed, which reads as an abandoned app. These tests pin the derivation so it
 * cannot drift back into a literal.
 */
describe("sampleWeek", () => {
  it("names the Monday–Thursday after the coming Sabbath", () => {
    // Friday, August 7, 2026 → Sabbath is August 8 → the week is August 10–13.
    expect(sampleWeek(new Date("2026-08-07T12:00:00-07:00")).range).toBe("August 10–13");
  });

  it("treats a Saturday as its own Sabbath rather than skipping a week", () => {
    expect(sampleWeek(new Date("2026-08-08T12:00:00-07:00")).range).toBe("August 10–13");
  });

  it("moves on the day after the Sabbath", () => {
    // Sunday, August 9 → the next Sabbath is August 15 → the week is August 17–20.
    expect(sampleWeek(new Date("2026-08-09T12:00:00-07:00")).range).toBe("August 17–20");
  });

  it("spells both months when the week crosses one", () => {
    // Saturday, August 29, 2026 → Monday August 31 through Thursday September 3.
    expect(sampleWeek(new Date("2026-08-29T12:00:00-07:00")).range).toBe("August 31 – September 3");
  });

  it("dates the publish receipt today, because the reader just pressed publish", () => {
    expect(sampleWeek(new Date("2026-08-07T12:00:00-07:00")).publishedAt).toBe("Friday, August 7 at 4:12 PM");
  });

  it("never returns a stale literal", () => {
    const range = sampleWeek(new Date("2026-08-07T12:00:00-07:00")).range;
    expect(range).not.toContain("July");
  });
});
