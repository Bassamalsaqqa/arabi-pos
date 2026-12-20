export const defaultTimeZone = "Asia/Hebron";

const dates = new Map<string, Intl.DateTimeFormat>();

/** Calendar keys for the selected branch, independent of the device's timezone. */
export function storeDay(timeZone = defaultTimeZone, at: Date | string = new Date()) {
  const format = dates.get(timeZone) ?? new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  dates.set(timeZone, format);
  return format.format(new Date(at));
}

export function addDays(day: string, days: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface DateRange { from: string; to: string }
export type Period = "today" | "week" | "month" | "custom" | "all";

export function isRangeValid({ from, to }: DateRange) {
  return /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to)) &&
    addDays(from, 0) === from && addDays(to, 0) === to && addDays(from, 365) >= to;
}

export function periodDates(period: Period, today: string, custom: DateRange): DateRange {
  if (period === "custom" || period === "all") return custom;
  const from = period === "today" ? today : period === "month" ? today.slice(0, 8) + "01" : addDays(today, -6);
  return { from, to: today };
}
