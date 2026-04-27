// Tiny helpers shared by all mock api modules.
// Simulates network latency and provides a uid generator.

export const delay = (ms = 180) => new Promise((r) => setTimeout(r, ms));

export const uid = (prefix = "id") =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Get the current store id. In production this comes from auth context / JWT. */
export function getCurrentStoreId(): string {
  return "store_1";
}

/** Wrap a synchronous result in a delayed promise so callers always await. */
export async function ok<T>(value: T, ms = 180): Promise<T> {
  await delay(ms);
  return value;
}

export function isToday(iso: string) {
  const d = new Date(iso);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

export function isSameDay(iso: string, day: Date) {
  const d = new Date(iso);
  return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
}
