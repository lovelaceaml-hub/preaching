/**
 * The sample week shown in the public Preaching demo.
 *
 * These dates used to be the string "July 20–23", written into five places by
 * hand. By August the public demo was inviting the congregation to "prepare the
 * week of July 20–23", which reads as an app nobody has touched in a month —
 * the opposite of what a demo is for. Deriving the week means it is never wrong
 * again and nobody has to remember to edit it.
 *
 * Computed on the SERVER and passed down as a prop. Working it out inside the
 * client component would make the server and client disagree whenever the two
 * clocks fall on different sides of midnight, and a hydration mismatch throws
 * away the server render of the whole page.
 */

export type SampleWeek = {
  /** "August 10–13", or "August 31 – September 3" when the week crosses a month. */
  range: string;
  /** "Friday, August 7 at 4:12 PM" — the receipt for a publish the reader just pressed. */
  publishedAt: string;
};

const ZONE = "America/Los_Angeles";

function zonedToday(now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${parts}T12:00:00Z`);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function format(date: Date, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(date);
}

export function sampleWeek(now = new Date()): SampleWeek {
  const today = zonedToday(now);

  // The Sabbath the preparation week follows. Day 6 is Saturday; landing on a
  // Saturday keeps that same day rather than skipping a week ahead.
  const sabbath = addDays(today, (6 - today.getUTCDay() + 7) % 7);
  const monday = addDays(sabbath, 2);
  const thursday = addDays(sabbath, 5);

  const sameMonth = monday.getUTCMonth() === thursday.getUTCMonth();
  const range = sameMonth
    ? `${format(monday, { month: "long", day: "numeric" })}–${format(thursday, { day: "numeric" })}`
    : `${format(monday, { month: "long", day: "numeric" })} – ${format(thursday, { month: "long", day: "numeric" })}`;

  return {
    range,
    publishedAt: `${format(today, { weekday: "long", month: "long", day: "numeric" })} at 4:12 PM`,
  };
}
