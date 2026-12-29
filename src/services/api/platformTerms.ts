import type { PlanDefinition, Subscription, SubscriptionAccess, TenantPlan, TenantStatus } from "@/types";
import type { PlanUpdate, RetirementImpact, SubscriptionChange } from "@/types/platform";
import { anniversary, planRate, renewal, subscriptionPaused, validDay } from "@/utils/billing";
import { addDays, defaultTimeZone, storeDay } from "@/utils/storeTime";
import { ok, uid } from "./_utils";
import { auditLogs, planDefinitions, subscriptions, tenants, type DemoSubscription } from "./mockData";
import { appendAuditLog, invalid } from "./platformActivity";

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: defaultTimeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// Extensions and grace end at local midnight. Anniversaries keep the
// starting wall time, even when the platform offset changes.
function timestamp(date: string, start?: string) {
  const time = start ? clock.format(new Date(start)) : "00:00:00";
  const target = Date.parse(`${date}T${time}Z`);
  let instant = target;
  // Recheck the offset at the resulting instant on a clock-change day.
  for (let pass = 0; pass < 2; pass++) {
    const guess = new Date(instant);
    const local = Date.parse(`${storeDay(undefined, guess)}T${clock.format(guess)}Z`);
    instant += target - local;
  }
  // At the autumn clock change Laravel uses the first occurrence of a repeated hour.
  const earlier = new Date(instant - 3_600_000);
  if (storeDay(undefined, earlier) === date && clock.format(earlier) === time) return earlier.toISOString();
  return new Date(instant).toISOString();
}

function collectionStatus(value: DemoSubscription) {
  const state = value.billingStatus === "paused" ? value.pausedFrom?.billingStatus : value.billingStatus;
  if (state === "overdue" || state === "due") return state;
  const status = value.status === "suspended" ? value.pausedFrom?.status : value.status;
  return status === "past_due" ? "overdue" : "ok";
}

function present(value: DemoSubscription, serverTime = new Date().toISOString()): Subscription {
  const { pausedFrom: _, legacyManualAccess, originalTrialEnd: _original, ...sub } = value;
  const tenant = tenants.find(t => t.id === sub.tenantId);
  const trial = sub.status === "trialing";
  const endsAt = trial ? sub.trialEndsAt ?? null : sub.currentPeriodEndsAt;
  if (trial) sub.periodEnd = endsAt ? storeDay(undefined, endsAt) : null;
  // Keep evidence on the private row across a pause, as PaidService does.
  if (legacyManualAccess || subscriptionPaused(sub) || sub.cancelledAt || !["active", "past_due"].includes(sub.status)
    || !sub.anchorDate || !sub.billingInterval || sub.currency !== "ILS" || !sub.rate) sub.billableFrom = null;
  const today = storeDay(undefined, serverTime);
  sub.priorPeriods = sub.priorPeriods?.filter(p => sub.billableFrom && p.periodEnd <= sub.billableFrom && p.periodEnd <= today)
    .map(p => ({ ...p })) ?? [];
  sub.renewalPeriodEnd = sub.periodEnd;
  const access = (mode: SubscriptionAccess["mode"], reason: SubscriptionAccess["reason"]): Subscription => ({
    ...sub, collectionStatus: collectionStatus(value), access: { mode, reason, serverTime, endsAt, graceEndsAt: sub.graceEndsAt ?? null },
  });
  if (tenant?.status === "suspended") return access("restricted", "account_locked");
  if (sub.status === "cancelled" || sub.cancelledAt) return access("restricted", "cancelled");
  if (subscriptionPaused(sub)) return access("restricted", "paused");
  if (!endsAt || !sub.periodEnd) return access("restricted", "missing_subscription");
  if (legacyManualAccess && tenant?.status === "active" && sub.status === "active" && sub.billingStatus === "ok"
    && (!sub.trialEndsAt || (Date.parse(sub.trialEndsAt) < Date.parse(serverTime)
      && Date.parse(sub.trialEndsAt) < Date.parse(sub.currentPeriodEndsAt)))
    && !sub.graceDate && !sub.graceEndsAt && !sub.billingInterval && sub.rate == null && !sub.currency && !sub.anchorDate) {
    const plan = planDefinitions.find(p => p.id === sub.planId && p.code === tenant.plan && p.code !== "trial");
    if (plan) sub.renewalPeriodEnd = null;
    if (plan?.active) {
      const result = access("review", "legacy_terms");
      result.access.endsAt = null;
      return result;
    }
  }
  if (sub.status === "expired") return access("restricted", "expired");
  const now = Date.parse(serverTime);
  if (Date.parse(endsAt) <= now) {
    const inGrace = sub.graceEndsAt ? Date.parse(sub.graceEndsAt) > now : sub.graceDate && sub.graceDate > today;
    if (inGrace) return access("grace", "grace");
    return access("restricted", trial ? "trial_expired" : "expired");
  }
  if (sub.status === "past_due" || sub.billingStatus !== "ok") return access("warning", "due");
  if (Date.parse(endsAt) <= now + 7 * 86_400_000) return access("warning", trial ? "trial_ending" : "renewal");
  if (sub.rate == null || !sub.billingInterval) return access("review", "legacy_terms");
  return access("full", null);
}

export function createInitialSubscription(tenantId: string, code: TenantPlan, status: TenantStatus, days: number, interval: "monthly" | "yearly" = "monthly") {
  const plan = planDefinitions.find(p => p.code === code) ?? invalid("plan");
  const rate = planRate(plan, interval) ?? invalid("rate");
  const startsAt = new Date().toISOString();
  const start = storeDay(undefined, startsAt);
  const trial = status === "trial";
  const end = trial ? addDays(start, days) : anniversary(start, interval);
  const endsAt = timestamp(end, startsAt);
  const row: DemoSubscription = {
    id: "sub_" + tenantId, tenantId, planId: plan.id, rate, currency: "ILS", revision: 1, billingInterval: interval,
    periodStart: start, anchorDate: start, periodEnd: end, graceDate: null,
    billableFrom: !trial && rate > 0 ? start : null,
    status: trial ? "trialing" : "active", billingStatus: "ok", startsAt,
    currentPeriodStartsAt: startsAt, currentPeriodEndsAt: endsAt,
    trialEndsAt: trial ? endsAt : undefined, renewsAt: endsAt,
  };
  subscriptions.push(row);
  return row;
}

function keepLongerGrace(sub: DemoSubscription) {
  const longer = sub.graceEndsAt ? Date.parse(sub.graceEndsAt) > Date.parse(sub.currentPeriodEndsAt)
    : sub.graceDate && sub.periodEnd && sub.graceDate > sub.periodEnd;
  if (!longer) {
    sub.graceDate = null;
    sub.graceEndsAt = undefined;
  }
}

function hasLegacyTrialExtension(sub: DemoSubscription) {
  const end = Date.parse(sub.currentPeriodEndsAt);
  if (sub.revision !== 1 || sub.originalTrialEnd || sub.billingInterval || sub.rate != null || sub.currency || sub.anchorDate
    || !sub.trialEndsAt || !(end > Date.parse(sub.trialEndsAt)) || !sub.renewsAt || Date.parse(sub.renewsAt) !== end) return false;
  const extension = auditLogs.find(row => row.tenantId === sub.tenantId && row.targetType === "subscription"
    && row.targetId === sub.id && row.action === "subscription.extended");
  if (!extension) return false;
  const after = extension.after;
  if (!after) return true;
  if (after.status != null && after.status !== "trialing" && after.status !== "suspended") invalid("pauseReview");
  return ["currentPeriodEndsAt", "renewsAt"].every(key => {
    const date = after[key];
    if (!(key in after)) return true;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(date)) return false;
    const utc = /(?:Z|[+-]\d{2}:\d{2})$/.test(date) ? date : date + "Z";
    return Date.parse(utc.replace(" ", "T")) === end;
  });
}

// Keep early snapshots private until a later boundary proves they completed.
// Discard any scheduled month cut by a cancellation, switch or late extension.
function retainPeriods(sub: DemoSubscription, before: Subscription, until: string) {
  if (before.cancelledAt) {
    until = Number.isFinite(Date.parse(before.cancelledAt)) ? storeDay(undefined, before.cancelledAt) : "";
  }
  const periods = sub.priorPeriods?.filter(p => p.periodEnd <= until) ?? [];
  if (before.billableFrom && before.periodStart >= before.billableFrom && before.periodEnd && before.periodEnd <= until
    && before.rate && before.billingInterval && before.anchorDate && before.periodStart >= before.anchorDate) {
    periods.push({ periodStart: before.periodStart, periodEnd: before.periodEnd,
      billingInterval: before.billingInterval, rate: before.rate, anchorDate: before.anchorDate });
  }
  sub.priorPeriods = periods;
}

async function changeSubscription(tenantId: string, id: string | undefined, change: SubscriptionChange) {
  const tenant = tenants.find(row => row.id === tenantId) ?? invalid("tenantId");
  const sub = subscriptions.find(row => row.tenantId === tenantId) ?? invalid("subscriptionId");
  const { operation, revision, reason } = change;
  if (sub.id !== id || sub.revision !== revision) invalid("revision");
  if (!reason.trim()) invalid("reason");
  const cancelled = sub.status === "cancelled" || !!sub.cancelledAt;
  if (tenant.status === "suspended" || (cancelled && operation !== "renew")
    || (subscriptionPaused(sub) && !["resume", "cancel"].includes(operation))) invalid("status");
  const before = present(sub);
  if (sub.legacyManualAccess && (change.operation === "change-plan" || (change.operation === "edit"
    && (change.graceEndsAt || change.billingStatus === "due" || change.billingStatus === "overdue")))) invalid("servicePeriod");
  const today = storeDay(undefined, before.access.serverTime);
  switch (change.operation) {
    case "renew":
    case "change-plan": {
      const plan = planDefinitions.find(p => p.id === change.planId && p.active) ?? invalid("planId");
      if (plan.revision !== change.planRevision) invalid("planRevision");
      if (planRate(plan, change.billingInterval) !== change.rate) invalid("rate");
      if (change.operation === "renew") {
        const { early, start, end } = renewal(before, change.billingInterval);
        if (early && (change.planId !== sub.planId || sub.rate !== change.rate || change.billingInterval !== sub.billingInterval)) invalid("planId");
        if (start !== change.expectedPeriodStart || end !== change.expectedPeriodEnd || early !== change.expectedEarly) invalid("expectedPeriodStart");
        const startsAt = early ? before.currentPeriodEndsAt : before.access.serverTime;
        const endsAt = timestamp(end, startsAt);
        retainPeriods(sub, before, start);
        if (!early || !sub.anchorDate) sub.anchorDate = start;
        sub.legacyManualAccess = false;
        sub.billableFrom = change.rate > 0 ? (early && sub.billableFrom ? sub.billableFrom : start) : null;
        Object.assign(sub, {
          status: "active", billingStatus: collectionStatus(sub), periodStart: start, periodEnd: end,
          currentPeriodStartsAt: startsAt, currentPeriodEndsAt: endsAt, renewsAt: endsAt,
          cancelledAt: undefined, trialEndsAt: undefined, pausedFrom: undefined,
        });
        tenant.status = "active";
        keepLongerGrace(sub);
      } else {
        if ("expectedPeriodStart" in change || "expectedPeriodEnd" in change || "expectedEarly" in change) invalid("expectedPeriodStart");
        if (before.planId !== plan.id || before.billingInterval !== change.billingInterval || before.rate !== change.rate) {
          retainPeriods(sub, before, today);
          sub.billableFrom = sub.anchorDate && change.rate > 0 && ["active", "past_due"].includes(sub.status) ? today : null;
        }
      }
      if (before.planId !== plan.id) sub.priorPeriods = [];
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
      if (!validDay(end) || !before.periodEnd || end <= before.periodEnd || end <= today) invalid("currentPeriodEndsAt");
      if (before.periodEnd < today) {
        retainPeriods(sub, before, today);
        if (sub.billableFrom) sub.billableFrom = today;
      }
      sub.legacyManualAccess = false;
      sub.currentPeriodEndsAt = sub.renewsAt = timestamp(end);
      sub.periodEnd = end;
      if (sub.status === "trialing") sub.trialEndsAt = sub.currentPeriodEndsAt;
      if (sub.status === "expired") sub.status = "active";
      keepLongerGrace(sub);
      break;
    }
    case "cancel":
      retainPeriods(sub, before, today);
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
      if (sub.status === "suspended") {
        if (sub.pausedFrom?.status) sub.status = sub.pausedFrom.status;
        else {
          const trial = tenant.status === "trial";
          if (sub.pausedFrom || trial !== !!sub.trialEndsAt) invalid("pauseReview");
          if (trial && hasLegacyTrialExtension(sub)) {
            sub.originalTrialEnd = sub.trialEndsAt;
            sub.trialEndsAt = sub.currentPeriodEndsAt;
          }
          sub.status = trial ? "trialing" : "active";
        }
      }
      tenant.status = sub.status === "trialing" ? "trial" : "active";
      sub.billingStatus = collectionStatus(sub);
      sub.pausedFrom = undefined;
      break;
    case "edit": {
      const date = change.graceEndsAt;
      if (date !== undefined) {
        if (date && (sub.status === "expired" || !validDay(date) || !before.periodEnd || date <= before.periodEnd || date <= storeDay())) invalid("graceEndsAt");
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

// One opaque review per plan in the single-admin demo. Keep the evidence off plans and audit records.
const reviews = new Map<string, { snapshot: string; token: string }>();

function retirementImpact(id: string): RetirementImpact {
  const plan = planDefinitions.find(p => p.id === id) ?? invalid("planId");
  const now = new Date();
  const serverTime = now.toISOString();
  const companies: RetirementImpact["companies"] = [];
  const assigned = tenants.filter(t => t.plan === plan.code).sort((a, b) => a.id.localeCompare(b.id));
  const access = assigned.map(tenant => {
    const sub = subscriptions.find(s => s.tenantId === tenant.id);
    const state = sub && present(sub, serverTime).access;
    // Demo companies are created with managed subscriptions. Only live manual access hides a recorded end.
    const restricted = !state || state.mode === "restricted";
    const manual = state?.mode === "review" && state.reason === "legacy_terms" && state.endsAt === null;
    const end = sub?.currentPeriodEndsAt ?? null;
    const sales = restricted ? "restricted" : !manual || !end ? "unchanged"
      : now.getTime() >= Date.parse(end) ? "stop" : "deadline";
    companies.push({
      id: tenant.id, companyCode: tenant.companyCode, name: tenant.name, nameAr: tenant.nameAr,
      menuStops: !tenant.isPractice && plan.active && plan.capabilities.onlineMenu && !restricted && (tenant.status === "active" || tenant.status === "trial"),
      sales, deadline: sales === "deadline" ? end : null,
    });
    // The hidden end still matters after cutoff. Advancing server time alone does not invalidate consent.
    return [tenant.status, sub?.id, sub?.planId, sub?.status, sub?.billingStatus, state?.mode, state?.reason,
      state?.endsAt, state?.graceEndsAt, manual, end, sub?.graceDate];
  });
  const snapshot = JSON.stringify([plan.id, plan.revision, plan.active, companies, access]);
  const last = reviews.get(id);
  const token = last?.snapshot === snapshot ? last.token : uid("impact");
  reviews.set(id, { snapshot, token });
  return { token, companies };
}

export const mockTerms = {
  listSubscriptions: () => ok(subscriptions.map(row => present(row))),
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
  retirementImpact: async (id: string) => ok(retirementImpact(id)),
  updatePlan: async (id: string, { reason, revision, retirement, ...patch }: PlanUpdate) => {
    const row = planDefinitions.find(p => p.id === id) ?? invalid("planId");
    if (row.revision !== revision) invalid("revision");
    if (!reason.trim()) invalid("reason");
    if (row.active && patch.active === false) {
      const impact = retirementImpact(id);
      if ((retirement != null && retirement.token !== impact.token)
        || (impact.companies.length > 0 && retirement?.confirmed !== true)) invalid("retirement");
    }
    const before = { ...row };
    Object.assign(row, patch, { revision: revision + 1 });
    appendAuditLog({ action: "plan.changed", targetType: "plan", targetId: id, reason,
      before: { ...before, onlineMenu: before.capabilities.onlineMenu }, after: { ...row, onlineMenu: row.capabilities.onlineMenu } });
    return ok({ ...row });
  },
};
