import { isValidDate } from "@/lib/dates";

export const COMPANION_DAY_START = "06:00";
export const COMPANION_DAY_END = "22:00";
export const COMPANION_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export const COMPANION_SLOT_KEYS = Array.from({ length: 32 }, (_, index) => {
  const totalMinutes = 6 * 60 + index * 30;
  return `${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`;
});

export function isCompanionScheduleDate(value: string): boolean {
  return isValidDate(value);
}

export function isCompanionSlot(value: string): boolean {
  return COMPANION_SLOT_KEYS.includes(value);
}

export function isCompanionTimeRange(startTime: string, endTime: string): boolean {
  const pattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!pattern.test(startTime) || !pattern.test(endTime)) return false;
  if (
    startTime < COMPANION_DAY_START ||
    endTime > COMPANION_DAY_END ||
    startTime >= endTime
  ) {
    return false;
  }
  const minutes = (value: string) =>
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  return minutes(startTime) % 30 === 0 && minutes(endTime) % 30 === 0;
}
