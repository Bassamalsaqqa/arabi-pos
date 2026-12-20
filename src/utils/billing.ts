import { storeDay } from "@/utils/storeTime";
import type { PlatformInvoice, Subscription, Tenant, PlanDefinition } from "@/types";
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

export function currentTerms(tenant: Tenant, sub: Subscription | null | undefined, plan?: PlanDefinition) {
  return !!sub && plan?.id === sub.planId && plan.code === tenant.plan && sub.currency === "ILS"
    && sub.rate != null && Number.isFinite(sub.rate) && (sub.billingInterval === "monthly" || sub.billingInterval === "yearly");
}

export function estimated(tenant: Tenant, sub: Subscription | null | undefined, plan?: PlanDefinition) {
  return currentTerms(tenant, sub, plan) && sub?.status === "active" && ["full", "warning"].includes(sub.access.mode);
}

export function renewal(sub: Subscription | null, interval: BillingInterval) {
  const current = sub?.access.serverTime ?? new Date().toISOString();
  // A dated review still protects its deadline. Only manual access has no cutoff.
  const manual = sub?.access.mode === "review" && sub.access.reason === "legacy_terms" && sub.access.endsAt === null;
  const early = !!sub && !manual && ["active", "past_due"].includes(sub.status) && !sub.cancelledAt &&
    Date.parse(sub.currentPeriodEndsAt) > Date.parse(current);
  const start = early ? sub.periodEnd ?? "" : storeDay(undefined, current);
  return { early, start, end: anniversary(start, interval, early ? sub?.anchorDate : null) };
}

export function needsInvoiceReview(row: PlatformInvoice) {
  if (row.status === "void") return false;
  return row.currency !== "ILS" || !row.periodStart || !row.periodEnd || row.periodEnd <= row.periodStart
    || !row.dueDate || row.conflict || row.collectionReview;
}

export function invoiceAllowed(tenant: Tenant, terms: Subscription | null, plan?: PlanDefinition) {
  return currentTerms(tenant, terms, plan) && !!plan?.active && plan.currency === "ILS" && tenant.status === "active" &&
    !!terms && ["active", "past_due"].includes(terms.status) && !terms.cancelledAt && terms.rate != null && terms.rate > 0;
}
