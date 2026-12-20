import { anniversary } from "@/utils/billing";
import { addDays, storeDay } from "@/utils/storeTime";
import type {
  PlanDefinition,
  PlatformAuditAction,
  PlatformAuditLog,
  PlatformAuditTargetType,
  PlatformInvoice,
  PlatformInvoiceStatus,
  Subscription,
  SubscriptionStatus,
  TenantPlan,
  TenantStatus,
} from "@/types";
import {
  auditLogs,
  planDefinitions,
  platformInvoices,
  subscriptions,
  tenants,
} from "./mockData";
import { ok, uid } from "./_utils";

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const ACTOR = "admin_1";

function planIdForCode(code: TenantPlan): string {
  const p = planDefinitions.find((x) => x.code === code);
  return p?.id ?? "plan_trial";
}

function nowIso() {
  return new Date().toISOString();
}

function nextInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  const count = platformInvoices.filter((i) => i.invoiceNumber.startsWith(prefix)).length;
  const seq = String(count + 1).padStart(4, "0");
  return `${prefix}${seq}`;
}

/** Append an audit log entry. Exposed via api as well, but used internally. */
export function appendAuditLog(entry: {
  action: PlatformAuditAction;
  targetType: PlatformAuditTargetType;
  targetId: string;
  message: string;
  actorAdminId?: string;
}): PlatformAuditLog {
  const log: PlatformAuditLog = {
    id: uid("log"),
    actorAdminId: entry.actorAdminId ?? ACTOR,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    message: entry.message,
    createdAt: nowIso(),
  };
  auditLogs.unshift(log);
  return log;
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

const listPlans = () => ok<PlanDefinition[]>(planDefinitions.map((p) => ({ ...p })));

const getPlan = (id: string) => {
  const p = planDefinitions.find((x) => x.id === id);
  return ok<PlanDefinition | null>(p ? { ...p } : null);
};

const updatePlan = async (id: string, patch: Partial<PlanDefinition>) => {
  const p = planDefinitions.find((x) => x.id === id);
  if (!p) return ok<PlanDefinition | null>(null);
  Object.assign(p, patch, { id: p.id, code: p.code });
  return ok<PlanDefinition>({ ...p });
};

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

export interface SubscriptionFilters {
  status?: SubscriptionStatus | "all";
  planId?: string | "all";
  tenantId?: string;
}

const listSubscriptions = (filters: SubscriptionFilters = {}) => {
  let list = subscriptions.slice();
  if (filters.status && filters.status !== "all") list = list.filter((s) => s.status === filters.status);
  if (filters.planId && filters.planId !== "all") list = list.filter((s) => s.planId === filters.planId);
  if (filters.tenantId) list = list.filter((s) => s.tenantId === filters.tenantId);
  return ok<Subscription[]>(list.map((s) => ({ ...s })));
};

const getSubscriptionByTenant = (tenantId: string) => {
  const s = subscriptions.find((x) => x.tenantId === tenantId);
  return ok<Subscription | null>(s ? { ...s } : null);
};

const updateSubscription = async (id: string, patch: Partial<Subscription>) => {
  const s = subscriptions.find((x) => x.id === id);
  if (!s) return ok<Subscription | null>(null);
  Object.assign(s, patch, { id: s.id, tenantId: s.tenantId });
  return ok<Subscription>({ ...s });
};

const changeTenantPlan = async (tenantId: string, planId: string) => {
  const sub = subscriptions.find((s) => s.tenantId === tenantId);
  const plan = planDefinitions.find((p) => p.id === planId);
  const tenant = tenants.find((t) => t.id === tenantId);
  if (!sub || !plan || !tenant) return ok<Subscription | null>(null);
  const previous = tenant.plan;
  sub.planId = plan.id;
  tenant.plan = plan.code;
  appendAuditLog({
    action: "plan.changed",
    targetType: "tenant",
    targetId: tenantId,
    message: `Plan changed: ${previous} → ${plan.code}`,
  });
  return ok<Subscription>({ ...sub });
};

const extendSubscription = async (id: string, newCurrentPeriodEnd: string) => {
  const s = subscriptions.find((x) => x.id === id);
  if (!s) return ok<Subscription | null>(null);
  s.currentPeriodEndsAt = newCurrentPeriodEnd;
  s.renewsAt = newCurrentPeriodEnd;
  if (s.status === "expired" || s.status === "past_due") s.status = "active";
  appendAuditLog({
    action: "subscription.extended",
    targetType: "subscription",
    targetId: id,
    message: `Period extended to ${newCurrentPeriodEnd.slice(0, 10)}`,
  });
  return ok<Subscription>({ ...s });
};

const pauseSubscription = async (id: string) => {
  const s = subscriptions.find((x) => x.id === id);
  if (!s) return ok<Subscription | null>(null);
  s.status = "suspended";
  s.billingStatus = "paused";
  appendAuditLog({
    action: "subscription.paused",
    targetType: "subscription",
    targetId: id,
    message: "Subscription paused",
  });
  return ok<Subscription>({ ...s });
};

const resumeSubscription = async (id: string) => {
  const s = subscriptions.find((x) => x.id === id);
  if (!s) return ok<Subscription | null>(null);
  s.status = s.trialEndsAt && new Date(s.trialEndsAt) > new Date() ? "trialing" : "active";
  s.billingStatus = "ok";
  appendAuditLog({
    action: "subscription.resumed",
    targetType: "subscription",
    targetId: id,
    message: "Subscription resumed",
  });
  return ok<Subscription>({ ...s });
};

const cancelSubscription = async (id: string) => {
  const s = subscriptions.find((x) => x.id === id);
  if (!s) return ok<Subscription | null>(null);
  s.status = "cancelled";
  s.cancelledAt = nowIso();
  appendAuditLog({
    action: "subscription.cancelled",
    targetType: "subscription",
    targetId: id,
    message: "Subscription cancelled",
  });
  return ok<Subscription>({ ...s });
};

/** Sync subscription status when tenant.status changes from admin lifecycle. */
export function syncSubscriptionFromTenantStatus(tenantId: string, tenantStatus: TenantStatus) {
  const s = subscriptions.find((x) => x.tenantId === tenantId);
  if (!s) return;
  if (tenantStatus === "suspended") {
    s.status = "suspended";
    s.billingStatus = "paused";
  } else if (tenantStatus === "trial") {
    s.status = "trialing";
    s.billingStatus = "ok";
  } else if (tenantStatus === "active") {
    s.status = "active";
    if (s.billingStatus === "paused") s.billingStatus = "ok";
  }
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export interface InvoiceFilters {
  status?: PlatformInvoiceStatus | "all";
  tenantId?: string;
}

export interface CreateInvoicePayload {
  tenantId: string;
  subscriptionId?: string;
  amount: number;
  currency?: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  status?: PlatformInvoiceStatus;
  note?: string;
}

const listInvoices = (filters: InvoiceFilters = {}) => {
  let list = platformInvoices.slice();
  if (filters.status && filters.status !== "all") list = list.filter((i) => i.status === filters.status);
  if (filters.tenantId) list = list.filter((i) => i.tenantId === filters.tenantId);
  list.sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : -1));
  return ok<PlatformInvoice[]>(list.map((i) => ({ ...i })));
};

const getInvoicesForTenant = (tenantId: string) =>
  ok<PlatformInvoice[]>(
    platformInvoices.filter((i) => i.tenantId === tenantId).map((i) => ({ ...i })),
  );

const createInvoice = async (payload: CreateInvoicePayload) => {
  const sub =
    subscriptions.find((s) => s.id === payload.subscriptionId) ??
    subscriptions.find((s) => s.tenantId === payload.tenantId);
  if (!sub) throw new Error("platform/no-subscription");
  const inv: PlatformInvoice = {
    id: uid("pinv"),
    tenantId: payload.tenantId,
    subscriptionId: sub.id,
    invoiceNumber: nextInvoiceNumber(),
    amount: payload.amount,
    currency: payload.currency ?? "ILS",
    periodStart: payload.periodStart,
    periodEnd: payload.periodEnd,
    issuedAt: nowIso(),
    dueDate: payload.dueDate,
    status: payload.status ?? "issued",
    note: payload.note,
  };
  platformInvoices.unshift(inv);
  appendAuditLog({
    action: "invoice.created",
    targetType: "invoice",
    targetId: inv.id,
    message: `Invoice ${inv.invoiceNumber} created (${inv.amount} ${inv.currency})`,
  });
  return ok<PlatformInvoice>({ ...inv });
};

const markInvoicePaid = async (
  id: string,
  payload: { paidAt?: string; paymentMethod?: string; note?: string } = {},
) => {
  const inv = platformInvoices.find((i) => i.id === id);
  if (!inv) return ok<PlatformInvoice | null>(null);
  inv.status = "paid";
  inv.paidAt = payload.paidAt ?? nowIso();
  if (payload.paymentMethod) inv.paymentMethod = payload.paymentMethod;
  if (payload.note) inv.note = payload.note;
  appendAuditLog({
    action: "invoice.paid",
    targetType: "invoice",
    targetId: id,
    message: `Invoice ${inv.invoiceNumber} marked paid`,
  });
  return ok<PlatformInvoice>({ ...inv });
};

const voidInvoice = async (id: string) => {
  const inv = platformInvoices.find((i) => i.id === id);
  if (!inv) return ok<PlatformInvoice | null>(null);
  inv.status = "void";
  appendAuditLog({
    action: "invoice.voided",
    targetType: "invoice",
    targetId: id,
    message: `Invoice ${inv.invoiceNumber} voided`,
  });
  return ok<PlatformInvoice>({ ...inv });
};

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface AuditFilters {
  action?: PlatformAuditAction | "all";
  targetType?: PlatformAuditTargetType | "all";
  targetId?: string;
  limit?: number;
}

const listAuditLogs = (filters: AuditFilters = {}) => {
  let list = auditLogs.slice();
  if (filters.action && filters.action !== "all") list = list.filter((l) => l.action === filters.action);
  if (filters.targetType && filters.targetType !== "all") list = list.filter((l) => l.targetType === filters.targetType);
  if (filters.targetId) list = list.filter((l) => l.targetId === filters.targetId);
  list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  if (filters.limit) list = list.slice(0, filters.limit);
  return ok<PlatformAuditLog[]>(list.map((l) => ({ ...l })));
};

// ---------------------------------------------------------------------------
// Lifecycle helpers used by adminApi
// ---------------------------------------------------------------------------

/** Create the initial subscription for a brand-new tenant. Synchronous (no delay). */
export function createInitialSubscription(
  tenantId: string,
  plan: TenantPlan,
  status: TenantStatus,
  trialDays = 14,
  interval: "monthly" | "yearly" = "monthly",
): Subscription {
  const startsAt = nowIso();
  const periodStart = startsAt;
  const due = status === "trial" ? addDays(storeDay(), trialDays) : anniversary(storeDay(), interval);
  const periodEnd = due + "T00:00:00.000Z";
  const trialEndsAt = status === "trial" ? periodEnd : undefined;
  const sub: Subscription = {
    id: `sub_${tenantId}`,
    tenantId,
    planId: planIdForCode(plan),
    status: status === "suspended" ? "suspended" : status === "trial" ? "trialing" : "active",
    startsAt,
    trialEndsAt,
    currentPeriodStartsAt: periodStart,
    currentPeriodEndsAt: periodEnd,
    renewsAt: periodEnd,
    billingStatus: status === "suspended" ? "paused" : "ok",
  };
  subscriptions.push(sub);
  return sub;
}

// ---------------------------------------------------------------------------
// Public API surface
// ---------------------------------------------------------------------------

export const platformBillingApi = {
  // plans
  listPlans,
  getPlan,
  updatePlan,
  // subscriptions
  listSubscriptions,
  getSubscriptionByTenant,
  updateSubscription,
  changeTenantPlan,
  extendSubscription,
  pauseSubscription,
  resumeSubscription,
  cancelSubscription,
  // invoices
  listInvoices,
  getInvoicesForTenant,
  createInvoice,
  markInvoicePaid,
  voidInvoice,
  // audit
  listAuditLogs,
  appendAuditLog: (entry: Parameters<typeof appendAuditLog>[0]) =>
    ok<PlatformAuditLog>(appendAuditLog(entry)),
  // helpers
  syncSubscriptionFromTenantStatus,
  createInitialSubscription,
};

export type PlatformBillingApi = typeof platformBillingApi;

export async function mockOverview(): Promise<import("@/types/platform").PlatformOverview> {
  const today = storeDay();
  const periodStart = today.slice(0, 8) + "01";
  const issued = platformInvoices.filter(row => !["void", "draft"].includes(row.status) && storeDay(undefined,row.issuedAt) >= periodStart);
  const overdue = platformInvoices.filter(row => ["issued","overdue"].includes(row.status) && row.dueDate.slice(0,10) < today);
  const sum = (rows: PlatformInvoice[]) => rows.reduce((acc,row) => acc + Math.round(row.amount * 100), 0) / 100;
  const active = subscriptions.filter(s => s.status === "active");
  const attention: import("@/types/platform").FollowUp[] = tenants.flatMap(tenant => {
    const sub = subscriptions.find(s => s.tenantId === tenant.id);
    const due = overdue.filter(row => row.tenantId === tenant.id);
    const reasons: import("@/types/platform").FollowUpReason[] = [];
    if (due.length) reasons.push("overdue");
    if (tenant.status === "suspended") reasons.push("account_locked");
    if (!sub) reasons.push("missing_subscription");
    else if (sub.status === "cancelled") reasons.push("cancelled");
    else if (sub.status === "suspended") reasons.push("paused");
    else if (sub.billingStatus !== "ok") reasons.push("due");
    else if (sub.trialEndsAt && Date.parse(sub.trialEndsAt) - Date.now() <= 604800000) reasons.push("trial_ending");
    return reasons.length ? [{ tenantId: tenant.id, name: tenant.name, nameAr: tenant.nameAr, companyCode: tenant.companyCode || "",
      reasons, deadline: sub?.trialEndsAt ?? sub?.currentPeriodEndsAt, overdue: sum(due), oldestDue: due[0]?.dueDate,
      access: tenant.status === "suspended" ? "restricted" as const : "warning" as const }] : [];
  });
  const missing = tenants.filter(t => !subscriptions.some(s => s.tenantId === t.id)).length;
  return { asOf: today, periodStart, timezone: "Asia/Hebron", currency: "ILS",
    companies: tenants.length, activeSubscriptions: active.length,
    monthlyEstimate: active.reduce((acc,sub) => acc + Math.round((planDefinitions.find(p => p.id === sub.planId)?.monthlyPrice ?? 0) * 100), 0) / 100,
    issued: sum(issued), issuedCount: issued.length, overdue: sum(overdue), overdueCount: overdue.length,
    collected: sum(platformInvoices.filter(row => row.status === "paid" && row.paidAt && storeDay(undefined,row.paidAt) >= periodStart)),
    incomplete: !!missing, unconfirmedSubscriptions: missing, invoiceConflicts: 0, unknownInvoices: 0, attention };
}
