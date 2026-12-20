import type { PlanDefinition } from "@/types";
import type { BillingInterval } from "@/types/platform";

export function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

/** Mirror BillingCalendar. Each period ends at the exclusive local anniversary. */
export function anniversary(start: string, interval: BillingInterval, anchor?: string | null) {
  if (!validDay(start)) return "";
  const [year, month, day] = start.split("-").map(Number);
  const original = anchor && validDay(anchor) ? Number(anchor.slice(-2)) : day;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const target = Math.min(original, last) === day ? original : day;
  const next = new Date(Date.UTC(year, month + (interval === "yearly" ? 12 : 1), 0));
  next.setUTCDate(Math.min(target, next.getUTCDate()));
  return next.toISOString().slice(0, 10);
}

export function planRate(plan: PlanDefinition | undefined, interval: BillingInterval) {
  if (!plan?.active || plan.currency !== "ILS") return;
  const price = interval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice;
  return Number.isFinite(price) && price >= 0 ? price : undefined;
}
