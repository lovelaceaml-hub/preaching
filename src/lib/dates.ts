const LV_TZ = "America/Los_Angeles";

/** Today's date in Las Vegas as YYYY-MM-DD, regardless of server timezone. */
export function todayLV(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LV_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Preaching happens Monday through Thursday only. */
export function isPreachingDay(isoDate: string): boolean {
  const day = new Date(`${isoDate}T12:00:00`).getDay();
  return day >= 1 && day <= 4;
}

/** The given date if it's Mon–Thu, otherwise the next Mon–Thu date. */
export function nextPreachingDay(isoDate: string): string {
  let d = isoDate;
  while (!isPreachingDay(d)) d = addDays(d, 1);
  return d;
}

/** Step to the previous/next preaching day from a date (dir = -1 or 1). */
export function stepPreachingDay(isoDate: string, dir: 1 | -1): string {
  let d = addDays(isoDate, dir);
  while (!isPreachingDay(d)) d = addDays(d, dir);
  return d;
}

/** The next `count` preaching days starting from `from` (inclusive). */
export function preachingDays(from: string, count: number): string[] {
  const out: string[] = [];
  let d = nextPreachingDay(from);
  while (out.length < count) {
    out.push(d);
    d = stepPreachingDay(d, 1);
  }
  return out;
}

export function isValidDate(s: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
}

/** e.g. "Tue, Jul 7" (en) or "mar 7 jul" (es) */
export function formatDate(isoDate: string, lang: "en" | "es"): string {
  const d = new Date(`${isoDate}T12:00:00`);
  return new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d);
}

export function formatDateLong(isoDate: string, lang: "en" | "es"): string {
  const d = new Date(`${isoDate}T12:00:00`);
  return new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(d);
}
