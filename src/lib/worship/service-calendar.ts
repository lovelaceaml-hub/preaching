/**
 * Pure Las Vegas worship-service calendar rules.
 *
 * Dates and local times remain explicit instead of being inferred from the
 * server timezone. Generated services are always administrator-review drafts;
 * this module never publishes a service.
 */

export const WORSHIP_TIME_ZONE = "America/Los_Angeles" as const;
export const WORSHIP_SERVICE_CALENDAR_VERSION = "1.0.0";

export type StandardWorshipServiceSlot =
  | "tuesday"
  | "saturday_morning"
  | "saturday_afternoon"
  | "saturday_evening";
export type WorshipServiceSlot = StandardWorshipServiceSlot | "special";
export type WorshipServiceState =
  | "draft"
  | "published"
  | "changed"
  | "cancelled";
export type WorshipTimeProfile = "normal" | "seasonal";

export interface WorshipDateRange {
  startDate: string;
  /** Exclusive, so callers can compose adjacent ranges without duplicates. */
  endDateExclusive: string;
}

export interface WorshipSeasonalWindow {
  /** Inclusive. */
  trumpetsDate: string;
  /** Exclusive: the normal schedule resumes on Passover itself. */
  passoverDate: string;
}

export interface WorshipServiceReview {
  required: true;
  status: "pending_admin_review" | "approved" | "changes_requested";
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
}

export interface WorshipServiceDraft {
  id: string;
  state: "draft";
  source: "generated";
  generationRule: "standard_tuesday_saturday";
  serviceDate: string;
  slot: StandardWorshipServiceSlot;
  label: string;
  localStartTime: string;
  startsAt: string;
  timezone: typeof WORSHIP_TIME_ZONE;
  timeProfile: WorshipTimeProfile;
  review: WorshipServiceReview;
}

export interface GenerateStandardWorshipServiceDraftsInput {
  range?: WorshipDateRange;
  anchor?: Date | string;
  seasonalWindows?: WorshipSeasonalWindow[];
}

const NORMAL_TIMES: Readonly<Record<StandardWorshipServiceSlot, string>> = {
  tuesday: "20:00",
  saturday_morning: "09:00",
  saturday_afternoon: "15:00",
  saturday_evening: "20:00",
};

const SEASONAL_TIMES: Readonly<Record<StandardWorshipServiceSlot, string>> = {
  tuesday: "19:30",
  saturday_morning: "10:00",
  saturday_afternoon: "14:30",
  saturday_evening: "19:30",
};

const SERVICE_LABELS: Readonly<Record<StandardWorshipServiceSlot, string>> = {
  tuesday: "Third Day",
  saturday_morning: "Sabbath Morning",
  saturday_afternoon: "Sabbath Afternoon",
  saturday_evening: "Sabbath Evening",
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function requireIsoDate(value: string, label: string): void {
  if (!isIsoDate(value)) throw new Error(`${label} must be a valid YYYY-MM-DD date.`);
}

export function lasVegasDate(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: WORSHIP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(date: string, days: number): string {
  requireIsoDate(date, "date");
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day + days));
  return `${parsed.getUTCFullYear()}-${pad(parsed.getUTCMonth() + 1)}-${pad(
    parsed.getUTCDate()
  )}`;
}

function daysInMonth(year: number, monthOneBased: number): number {
  return new Date(Date.UTC(year, monthOneBased, 0)).getUTCDate();
}

export function addCalendarMonths(date: string, months: number): string {
  requireIsoDate(date, "date");
  if (!Number.isInteger(months)) throw new Error("months must be an integer.");
  const [year, month, day] = date.split("-").map(Number);
  const targetMonthIndex = month - 1 + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonthIndex = ((targetMonthIndex % 12) + 12) % 12;
  const targetMonth = normalizedMonthIndex + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
}

/**
 * The Worship timeline retains eighteen whole calendar months: the six before
 * this one, the current month, and the following eleven. The span stays inside
 * the API's 550-day maximum while letting people review complete past months.
 */
export function getWorshipTimelineRange(today: string): {
  fromDate: string;
  throughDate: string;
} {
  requireIsoDate(today, "today");
  const currentMonthStart = `${today.slice(0, 7)}-01`;
  return {
    fromDate: addCalendarMonths(currentMonthStart, -6),
    throughDate: addDays(addCalendarMonths(currentMonthStart, 12), -1),
  };
}

/**
 * Default planning window: one Las Vegas calendar month beginning on the
 * supplied local day. The exclusive end makes January 31 → February 28
 * explicit and avoids adding an accidental extra day.
 */
export function getDefaultOneMonthWorshipRange(
  anchor: Date | string
): WorshipDateRange {
  const startDate =
    typeof anchor === "string"
      ? anchor
      : lasVegasDate(anchor);
  requireIsoDate(startDate, "anchor");
  return {
    startDate,
    endDateExclusive: addCalendarMonths(startDate, 1),
  };
}

function weekday(date: string): number {
  requireIsoDate(date, "date");
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isSeasonalWorshipDate(
  date: string,
  seasonalWindows: WorshipSeasonalWindow[]
): boolean {
  requireIsoDate(date, "date");
  return seasonalWindows.some(
    (window) =>
      date >= window.trumpetsDate &&
      date < window.passoverDate
  );
}

export function validateSeasonalWindows(
  windows: WorshipSeasonalWindow[]
): WorshipSeasonalWindow[] {
  const sorted = windows
    .map((window) => ({ ...window }))
    .sort((left, right) =>
      left.trumpetsDate.localeCompare(right.trumpetsDate)
    );
  sorted.forEach((window, index) => {
    requireIsoDate(window.trumpetsDate, "trumpetsDate");
    requireIsoDate(window.passoverDate, "passoverDate");
    if (window.trumpetsDate >= window.passoverDate) {
      throw new Error("trumpetsDate must be before passoverDate.");
    }
    const previous = sorted[index - 1];
    if (previous && window.trumpetsDate < previous.passoverDate) {
      throw new Error("Seasonal worship windows may not overlap.");
    }
  });
  return sorted;
}

/**
 * Convert a Los Angeles wall-clock date/time to an ISO instant. Standard
 * worship times are away from DST's missing/repeated Sunday hour; deriving the
 * offset with Intl still keeps winter and summer services correct everywhere.
 */
export function lasVegasLocalDateTimeToInstant(
  date: string,
  time: string
): string {
  requireIsoDate(date, "date");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error("time must be valid 24-hour HH:MM.");
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: WORSHIP_TIME_ZONE,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  let instant = wallAsUtc;
  // Two passes settle the offset even near a DST boundary.
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = formatter.formatToParts(new Date(instant));
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((entry) => entry.type === type)?.value ?? "0");
    const represented = Date.UTC(
      value("year"),
      value("month") - 1,
      value("day"),
      value("hour") % 24,
      value("minute"),
      value("second")
    );
    instant += wallAsUtc - represented;
  }
  return new Date(instant).toISOString();
}

function slotDraft(
  date: string,
  slot: StandardWorshipServiceSlot,
  profile: WorshipTimeProfile
): WorshipServiceDraft {
  const localStartTime =
    profile === "seasonal" ? SEASONAL_TIMES[slot] : NORMAL_TIMES[slot];
  return {
    id: `wsvc_draft_${date.replaceAll("-", "")}_${slot}`,
    state: "draft",
    source: "generated",
    generationRule: "standard_tuesday_saturday",
    serviceDate: date,
    slot,
    label: SERVICE_LABELS[slot],
    localStartTime,
    startsAt: lasVegasLocalDateTimeToInstant(date, localStartTime),
    timezone: WORSHIP_TIME_ZONE,
    timeProfile: profile,
    review: {
      required: true,
      status: "pending_admin_review",
      reviewedBy: null,
      reviewedAt: null,
      note: null,
    },
  };
}

/**
 * Drafts standard Tuesday/Saturday services for administrator review.
 * Tuesday: one evening service. Saturday: morning, afternoon, evening.
 */
export function generateStandardWorshipServiceDrafts(
  input: GenerateStandardWorshipServiceDraftsInput = {}
): WorshipServiceDraft[] {
  if (!input.range && !input.anchor) {
    throw new Error(
      "An explicit Las Vegas anchor is required when range is omitted."
    );
  }
  const range =
    input.range ?? getDefaultOneMonthWorshipRange(input.anchor!);
  requireIsoDate(range.startDate, "range.startDate");
  requireIsoDate(range.endDateExclusive, "range.endDateExclusive");
  if (range.startDate >= range.endDateExclusive) {
    throw new Error("Worship date range must have a positive length.");
  }
  const seasonalWindows = validateSeasonalWindows(input.seasonalWindows ?? []);
  const drafts: WorshipServiceDraft[] = [];

  for (
    let date = range.startDate;
    date < range.endDateExclusive;
    date = addDays(date, 1)
  ) {
    const day = weekday(date);
    const profile: WorshipTimeProfile = isSeasonalWorshipDate(
      date,
      seasonalWindows
    )
      ? "seasonal"
      : "normal";
    if (day === 2) {
      drafts.push(slotDraft(date, "tuesday", profile));
    } else if (day === 6) {
      drafts.push(slotDraft(date, "saturday_morning", profile));
      drafts.push(slotDraft(date, "saturday_afternoon", profile));
      drafts.push(slotDraft(date, "saturday_evening", profile));
    }
  }
  return drafts;
}

export const STANDARD_WORSHIP_TIMES = {
  normal: NORMAL_TIMES,
  seasonal: SEASONAL_TIMES,
} as const;
