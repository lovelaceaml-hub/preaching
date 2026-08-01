type DatedService = {
  serviceDate: string;
};

export type ScheduleMonth<T extends DatedService> = {
  key: string;
  label: string;
  services: T[];
};

export function scheduleMonthKey(serviceDate: string): string {
  return serviceDate.slice(0, 7);
}

export function scheduleMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
}

export function groupServicesByMonth<T extends DatedService>(
  services: T[],
): ScheduleMonth<T>[] {
  const servicesByMonth = new Map<string, T[]>();
  for (const service of services) {
    const key = scheduleMonthKey(service.serviceDate);
    servicesByMonth.set(key, [...(servicesByMonth.get(key) ?? []), service]);
  }

  return [...servicesByMonth.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, monthServices]) => ({
      key,
      label: scheduleMonthLabel(key),
      services: monthServices,
    }));
}

export function currentScheduleMonthKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    timeZone: "America/Los_Angeles",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return year && month ? `${year}-${month}` : "";
}

export function initialScheduleMonthKey(
  monthKeys: string[],
  currentMonthKey = currentScheduleMonthKey(),
): string {
  if (!monthKeys.length) return "";
  return (
    monthKeys.find((monthKey) => monthKey >= currentMonthKey) ??
    monthKeys[monthKeys.length - 1]
  );
}
