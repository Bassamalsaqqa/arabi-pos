import type { PlatformInvoice } from "@/types";
import type { ActivityFilters, FollowUp, FollowUpReason, PlatformOverview } from "@/types/platform";
import { currentTerms, estimated, needsInvoiceReview } from "@/utils/billing";
import { storeDay } from "@/utils/storeTime";
import { auditLogs, planDefinitions, platformInvoices, tenants } from "./mockData";
import { mockInvoices } from "./platformInvoices";
import { mockTerms } from "./platformTerms";
import { ok } from "./_utils";

function page(filters: ActivityFilters) {
  const limit = filters.limit ?? 100;
  const list = auditLogs.filter(row =>
    (!filters.action || filters.action === "all" || row.action === filters.action)
    && (!filters.targetType || filters.targetType === "all" || row.targetType === filters.targetType)
    && (!filters.targetId || row.targetId === filters.targetId)
    && (!filters.tenantId || row.tenantId === filters.tenantId));
  const first = filters.before ? list.findIndex(log => log.id === filters.before) + 1 : 0;
  const rows = list.slice(first, first + limit);
  return { rows, nextCursor: first + limit < list.length ? rows[rows.length - 1].id : null };
}

export const platformBillingApi = {
  ...mockTerms,
  ...mockInvoices,
  listAuditLogs: (filters: ActivityFilters = {}) => ok(page(filters).rows),
  activity: (filters: ActivityFilters) => ok(page(filters)),
};

export async function mockOverview(): Promise<PlatformOverview> {
  const today = storeDay();
  const periodStart = today.slice(0, 8) + "01";
  const month = (day: string) => day >= periodStart && day <= today;
  const [invoices, subscriptions] = await Promise.all([mockInvoices.listInvoices(), mockTerms.listSubscriptions()]);
  const issued = invoices.filter(row => row.currency === "ILS" && !["void", "draft"].includes(row.status) && month(row.issueDate));
  const overdue = invoices.filter(row => row.currency === "ILS" && row.status === "overdue");
  const sum = (rows: PlatformInvoice[]) => rows.reduce((acc, row) => acc + Math.round(row.amount * 100), 0) / 100;
  const collected = platformInvoices.flatMap(row => row.events).reduce((total, event) => {
    if (!month(event.date) || event.currency !== "ILS") return total;
    const sign = event.kind === "payment" ? 1 : ["refund", "payment_reversed"].includes(event.kind) ? -1 : 0;
    return total + sign * Math.round(event.amount * 100);
  }, 0) / 100;
  const exceptions = invoices.filter(needsInvoiceReview);
  let monthly = 0, annual = 0, activeSubscriptions = 0, unconfirmedSubscriptions = 0;
  const attention: FollowUp[] = [];
  for (const tenant of tenants) {
    const sub = subscriptions.find(s => s.tenantId === tenant.id);
    const plan = planDefinitions.find(p => p.id === sub?.planId);
    const due = overdue.filter(row => row.tenantId === tenant.id).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
    const reasons = new Set<FollowUpReason>();
    if (due.length) reasons.add("overdue");
    if (sub?.access.reason) reasons.add(sub.access.reason);
    if (exceptions.some(i => i.tenantId === tenant.id)) reasons.add("invoice_review");
    if (!currentTerms(tenant, sub, plan)) {
      reasons.add(sub ? "legacy_terms" : "missing_subscription");
      unconfirmedSubscriptions++;
    } else if (!plan?.active) reasons.add("retired_plan");
    if (sub && estimated(tenant, sub, plan)) {
      activeSubscriptions++;
      if (sub.billingInterval === "yearly") annual += Math.round(sub.rate! * 100);
      else monthly += Math.round(sub.rate! * 100);
    }
    if (reasons.size) attention.push({ tenantId: tenant.id, name: tenant.name, nameAr: tenant.nameAr,
      companyCode: tenant.companyCode ?? "", reasons: [...reasons], access: sub?.access.mode ?? "review",
      deadline: sub?.access.mode === "grace" ? sub.graceDate : sub?.access.endsAt ? sub.periodEnd : null, oldestDue: due[0]?.dueDate, overdue: sum(due) });
  }
  attention.sort((a, b) => (a.oldestDue || a.deadline || "9999").localeCompare(b.oldestDue || b.deadline || "9999"));
  return {
    asOf: today, periodStart, timezone: "Asia/Hebron", currency: "ILS", companies: tenants.length, activeSubscriptions,
    monthlyEstimate: (monthly + Math.round(annual / 12)) / 100,
    issued: sum(issued), issuedCount: issued.length, overdue: sum(overdue), overdueCount: overdue.length, collected,
    incomplete: !!unconfirmedSubscriptions || exceptions.length > 0, unconfirmedSubscriptions,
    invoiceConflicts: exceptions.filter(row => row.conflict).length, unknownInvoices: exceptions.filter(row => !row.conflict).length, attention,
  };
}
