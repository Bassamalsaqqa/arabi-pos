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
