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
  return !tenant.isPractice && currentTerms(tenant, sub, plan) && sub?.status === "active" && ["full", "warning"].includes(sub.access.mode);
}

export function hasAutomaticPeriod(sub: Subscription | null) {
  if (!sub) return false;
  // Older responses only identify undated manual access. Protect every other recorded deadline.
  if (sub.renewalPeriodEnd === undefined) {
    return sub.access.mode === "review" && sub.access.reason === "legacy_terms" && sub.access.endsAt === null;
  }
  return sub.renewalPeriodEnd === null && !!sub.periodEnd && sub.status === "active";
}

export function renewal(sub: Subscription | null, interval: BillingInterval) {
  const current = sub?.access.serverTime ?? new Date().toISOString();
  const early = !!sub && !hasAutomaticPeriod(sub) && ["active", "past_due"].includes(sub.status) && !sub.cancelledAt &&
    Date.parse(sub.currentPeriodEndsAt) > Date.parse(current);
  const start = early ? sub.renewalPeriodEnd ?? sub.periodEnd ?? "" : storeDay(undefined, current);
  return { early, start, end: anniversary(start, interval, early ? sub?.anchorDate : null) };
}

export function needsInvoiceReview(row: PlatformInvoice) {
  if (row.status === "void") return false;
  return row.currency !== "ILS" || !row.periodStart || !row.periodEnd || row.periodEnd <= row.periodStart
    || !row.dueDate || row.conflict || row.collectionReview;
}

export function subscriptionPaused(sub: Pick<Subscription, "status" | "billingStatus" | "cancelledAt"> | null) {
  return !!sub && sub.status !== "cancelled" && !sub.cancelledAt && (sub.status === "suspended" || sub.billingStatus === "paused");
}

export function invoiceAllowed(tenant: Tenant, terms: Subscription | null, plan?: PlanDefinition) {
  return currentTerms(tenant, terms, plan) && !!plan?.active && plan.currency === "ILS" && tenant.status === "active" &&
    !subscriptionPaused(terms) && !!terms?.billableFrom && validDay(terms.billableFrom) &&
    ["active", "past_due"].includes(terms.status) && !terms.cancelledAt && terms.rate != null && terms.rate > 0;
}

/** Use only a whole documented prior period before the current paid-service boundary. */
export function serviceQuote(sub: Pick<Subscription, "billableFrom" | "priorPeriods" | "billingInterval" | "rate" | "anchorDate" | "periodEnd"> | null,
  start: string, end?: string, today = storeDay()) {
  if (!sub?.billableFrom || !validDay(sub.billableFrom) || !validDay(start) || !sub.billingInterval || !sub.rate) return;
  if (start >= sub.billableFrom) {
    if (sub.periodEnd && sub.periodEnd < today && start < today && end && end > sub.periodEnd) return;
    return { rate: sub.rate, billingInterval: sub.billingInterval, anchorDate: sub.anchorDate, periodEnd: undefined };
  }
  const boundary = sub.billableFrom;
  return sub.priorPeriods?.find(p => p.periodStart === start && validDay(p.periodEnd) && p.periodEnd > start
    && p.periodEnd <= boundary && p.periodEnd <= today && (end === undefined || p.periodEnd === end));
}
