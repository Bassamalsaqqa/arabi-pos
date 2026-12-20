import type { PlatformAuditAction, PlatformAuditLog, PlatformAuditTargetType, PlatformInvoice, PlatformInvoiceStatus } from "@/types";
import { storeDay } from "@/utils/storeTime";
import { auditLogs, planDefinitions, platformInvoices, subscriptions, tenants } from "./mockData";
import { appendAuditLog } from "./platformActivity";
import { mockTerms } from "./platformTerms";
import { ok, uid } from "./_utils";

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
export const platformBillingApi = {
  ...mockTerms,
  // invoices
  listInvoices,
  getInvoicesForTenant,
  createInvoice,
  markInvoicePaid,
  voidInvoice,
  // audit
  listAuditLogs,
};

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
