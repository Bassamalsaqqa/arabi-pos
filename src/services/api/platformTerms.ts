import type { PlanDefinition, Subscription, SubscriptionAccess, TenantPlan, TenantStatus } from "@/types";
import type { PlanUpdate, SubscriptionChange } from "@/types/platform";
import { anniversary, planRate, renewal, validDay } from "@/utils/billing";
import { addDays, storeDay } from "@/utils/storeTime";
import { ok } from "./_utils";
import { planDefinitions, subscriptions, tenants, type DemoSubscription } from "./mockData";
import { appendAuditLog, invalid } from "./platformActivity";

const timestamp = (date: string) => date + "T00:00:00.000Z";

function collectionStatus(value: DemoSubscription) {
  const state = value.billingStatus === "paused" ? value.pausedFrom?.billingStatus : value.billingStatus;
  if (state === "overdue" || state === "due") return state;
  return value.status === "past_due" || value.pausedFrom?.status === "past_due" ? "overdue" : "ok";
}

function present(value: DemoSubscription): Subscription {
  const { pausedFrom: _, legacyManualAccess, ...sub } = value;
  const tenant = tenants.find(t => t.id === sub.tenantId);
  const serverTime = new Date().toISOString();
  sub.priorPeriods = sub.priorPeriods?.filter(p => sub.billableFrom && p.periodEnd <= sub.billableFrom).map(p => ({ ...p })) ?? [];
  const access = (mode: SubscriptionAccess["mode"], reason: SubscriptionAccess["reason"]): Subscription => ({
    ...sub, collectionStatus: collectionStatus(value), access: { mode, reason, serverTime, endsAt: sub.currentPeriodEndsAt, graceEndsAt: sub.graceEndsAt ?? null },
  });
  if (tenant?.status === "suspended") return access("restricted", "account_locked");
  if (sub.status === "cancelled") return access("restricted", "cancelled");
  if (sub.status === "suspended" || sub.billingStatus === "paused") return access("restricted", "paused");
  if (!sub.periodEnd) return access("restricted", "missing_subscription");
  if (legacyManualAccess && tenant?.status === "active" && sub.status === "active" && sub.billingStatus === "ok"
    && (!sub.trialEndsAt || (Date.parse(sub.trialEndsAt) < Date.parse(serverTime)
      && Date.parse(sub.trialEndsAt) < Date.parse(sub.currentPeriodEndsAt)))
    && !sub.cancelledAt && !sub.graceDate && !sub.billingInterval && sub.rate == null && !sub.currency && !sub.anchorDate
    && planDefinitions.some(p => p.id === sub.planId && p.active && p.code === tenant.plan && p.code !== "trial")) {
    const result = access("review", "legacy_terms");
    result.access.endsAt = null;
    result.billableFrom = null;
    return result;
  }
  const trial = sub.status === "trialing";
  if (sub.status === "expired" || sub.periodEnd <= storeDay()) {
    if (sub.status !== "expired" && sub.graceDate && sub.graceDate > storeDay()) return access("grace", "grace");
    return access("restricted", trial ? "trial_expired" : "expired");
  }
  if (sub.status === "past_due" || sub.billingStatus !== "ok") return access("warning", "due");
  if (sub.periodEnd <= addDays(storeDay(), 7)) return access("warning", trial ? "trial_ending" : "renewal");
  if (sub.rate == null || !sub.billingInterval) return access("review", "legacy_terms");
  return access("full", null);
}

export function createInitialSubscription(tenantId: string, code: TenantPlan, status: TenantStatus, days: number, interval: "monthly" | "yearly" = "monthly") {
  const plan = planDefinitions.find(p => p.code === code) ?? invalid("plan");
  const rate = planRate(plan, interval) ?? invalid("rate");
  const start = storeDay();
  const trial = status === "trial";
  const end = trial ? addDays(start, days) : anniversary(start, interval);
  const row: DemoSubscription = {
    id: "sub_" + tenantId, tenantId, planId: plan.id, rate, currency: "ILS", revision: 1, billingInterval: interval,
    periodStart: start, anchorDate: start, periodEnd: end, graceDate: null,
    billableFrom: !trial && rate > 0 ? start : null,
    status: trial ? "trialing" : "active", billingStatus: "ok", startsAt: new Date().toISOString(),
    currentPeriodStartsAt: timestamp(start), currentPeriodEndsAt: timestamp(end),
    trialEndsAt: trial ? timestamp(end) : undefined, renewsAt: timestamp(end),
  };
  subscriptions.push(row);
  return row;
}

function keepLongerGrace(sub: DemoSubscription, end: string) {
  if (!sub.graceDate || sub.graceDate <= end) {
    sub.graceDate = null;
    sub.graceEndsAt = undefined;
  }
}

async function changeSubscription(tenantId: string, id: string | undefined, change: SubscriptionChange) {
  const tenant = tenants.find(row => row.id === tenantId) ?? invalid("tenantId");
  const sub = subscriptions.find(row => row.tenantId === tenantId) ?? invalid("subscriptionId");
  const { operation, revision, reason } = change;
  if (sub.id !== id || sub.revision !== revision) invalid("revision");
  if (!reason.trim()) invalid("reason");
  if (tenant.status === "suspended" || (sub.status === "cancelled" && operation !== "renew")
    || (sub.status !== "cancelled" && (sub.status === "suspended" || sub.billingStatus === "paused") && !["resume", "cancel"].includes(operation))) invalid("status");
  const before = present(sub);
  if (sub.legacyManualAccess && (change.operation === "change-plan" || (change.operation === "edit"
    && (change.graceEndsAt || change.billingStatus === "due" || change.billingStatus === "overdue")))) invalid("servicePeriod");
  switch (change.operation) {
    case "renew":
    case "change-plan": {
      const plan = planDefinitions.find(p => p.id === change.planId && p.active) ?? invalid("planId");
      if (plan.revision !== change.planRevision) invalid("planRevision");
      if (planRate(plan, change.billingInterval) !== change.rate) invalid("rate");
      let effective = storeDay();
      if (change.operation === "renew") {
        const { early, start, end } = renewal(before, change.billingInterval);
        if (start !== change.expectedPeriodStart || end !== change.expectedPeriodEnd || early !== change.expectedEarly) invalid("expectedPeriodStart");
        if (early && (change.planId !== sub.planId || sub.rate !== change.rate || change.billingInterval !== sub.billingInterval)) invalid("planId");
        effective = start;
        if (!early || !sub.anchorDate) sub.anchorDate = start;
        sub.legacyManualAccess = false;
        sub.billableFrom = change.rate > 0 ? (early && sub.billableFrom ? sub.billableFrom : start) : null;
        Object.assign(sub, {
          status: "active", billingStatus: collectionStatus(sub), periodStart: start, periodEnd: end,
          currentPeriodStartsAt: timestamp(start), currentPeriodEndsAt: timestamp(end), renewsAt: timestamp(end),
          cancelledAt: undefined, trialEndsAt: undefined, pausedFrom: undefined,
        });
        tenant.status = "active";
        keepLongerGrace(sub, end);
      } else {
        if ("expectedPeriodStart" in change || "expectedPeriodEnd" in change || "expectedEarly" in change) invalid("expectedPeriodStart");
        if (before.planId !== plan.id || before.billingInterval !== change.billingInterval || before.rate !== change.rate) {
          sub.billableFrom = sub.anchorDate && change.rate > 0 && ["active", "past_due"].includes(sub.status) ? effective : null;
        }
      }
      if (before.planId !== plan.id) sub.priorPeriods = [];
      else if (before.billableFrom && before.periodStart >= before.billableFrom && before.periodEnd && before.periodEnd <= effective
        && before.rate && before.billingInterval && ["active", "past_due"].includes(before.status)) {
        sub.priorPeriods = [...(sub.priorPeriods ?? []), { periodStart: before.periodStart, periodEnd: before.periodEnd,
          billingInterval: before.billingInterval, rate: before.rate, anchorDate: before.anchorDate }];
      }
      sub.rate = change.rate;
      sub.billingInterval = change.billingInterval;
      sub.currency = "ILS";
      sub.planId = change.planId;
      tenant.plan = plan.code;
      tenant.revision = String(Number(tenant.revision ?? 1) + 1);
      break;
    }
    case "extend": {
      const end = change.currentPeriodEndsAt;
      if (!validDay(end) || !sub.periodEnd || end <= sub.periodEnd || end <= storeDay()) invalid("currentPeriodEndsAt");
      sub.legacyManualAccess = false;
      sub.currentPeriodEndsAt = sub.renewsAt = timestamp(end);
      sub.periodEnd = end;
      if (sub.status === "trialing") sub.trialEndsAt = timestamp(end);
      if (sub.status === "expired") sub.status = "active";
      keepLongerGrace(sub, end);
      break;
    }
    case "cancel":
      sub.legacyManualAccess = false;
      sub.pausedFrom ??= { status: sub.status, billingStatus: collectionStatus(sub) };
      sub.status = "cancelled";
      sub.cancelledAt = new Date().toISOString();
      sub.billingStatus = "paused";
      sub.renewsAt = sub.graceEndsAt = undefined;
      sub.graceDate = null;
      break;
    case "pause":
      sub.pausedFrom = { status: sub.status, billingStatus: sub.billingStatus };
      sub.status = "suspended";
      sub.billingStatus = "paused";
      break;
    case "resume":
      if (sub.status !== "suspended" && sub.billingStatus !== "paused") invalid("status");
      sub.status = sub.pausedFrom?.status ?? (tenant.status === "trial" ? "trialing" : "active");
      tenant.status = sub.status === "trialing" ? "trial" : "active";
      sub.billingStatus = collectionStatus(sub);
      sub.pausedFrom = undefined;
      break;
    case "edit": {
      const date = change.graceEndsAt;
      if (date !== undefined) {
        if (date && (sub.status === "expired" || !validDay(date) || !sub.periodEnd || date <= sub.periodEnd || date <= storeDay())) invalid("graceEndsAt");
        sub.graceDate = date;
        sub.graceEndsAt = date ? timestamp(date) : undefined;
      }
      if (change.billingStatus === "ok" && sub.status === "past_due") sub.status = "active";
      if (change.billingStatus) sub.billingStatus = change.billingStatus;
      if (change.manualNote !== undefined) sub.manualNote = change.manualNote;
    }
  }
  sub.revision++;
  const actions = {
    renew: "subscription.renewed", "change-plan": "plan.changed", extend: "subscription.extended",
    pause: "subscription.paused", resume: "subscription.resumed", edit: "subscription.updated", cancel: "subscription.cancelled",
  } as const;
  const result = present(sub);
  appendAuditLog({ action: actions[operation], tenantId, targetType: "subscription", targetId: sub.id,
    message: operation, reason, before, after: result });
  return ok(result);
}

export const mockTerms = {
  listSubscriptions: () => ok(subscriptions.map(present)),
  getSubscriptionByTenant: (id: string) => {
    const row = subscriptions.find(s => s.tenantId === id);
    return ok(row ? present(row) : null);
  },
  changeSubscription,
  listPlans: () => ok(planDefinitions.slice().sort((a, b) => a.sortOrder - b.sortOrder).map(row => ({ ...row }))),
  getPlan: async (id: string) => {
    const plan = planDefinitions.find(row => row.id === id) ?? invalid("planId");
    return ok<PlanDefinition>({ ...plan });
  },
  updatePlan: async (id: string, { reason, revision, ...patch }: PlanUpdate) => {
    const row = planDefinitions.find(p => p.id === id) ?? invalid("planId");
    if (row.revision !== revision) invalid("revision");
    if (!reason.trim()) invalid("reason");
    const before = { ...row };
    Object.assign(row, patch, { revision: revision + 1 });
    appendAuditLog({ action: "plan.changed", targetType: "plan", targetId: id, reason,
      before: { ...before, onlineMenu: before.capabilities.onlineMenu }, after: { ...row, onlineMenu: row.capabilities.onlineMenu } });
    return ok({ ...row });
  },
};
