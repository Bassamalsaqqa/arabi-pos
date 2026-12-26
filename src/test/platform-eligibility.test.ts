import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";
import type { InvoiceInput } from "@/types/platform";
import { invoiceAllowed, renewal } from "@/utils/billing";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2028-01-31T07:00:00Z");
});
afterEach(() => { vi.useRealTimers(); });

async function fixture(code: string) {
  const { tenant } = await api.admin.createTenant({
    companyCode: code, name: code, ownerName: "Owner", ownerUsername: "owner", ownerEmail: code + "@example.test",
    ownerPassword: "test-owner", branchName: "Main", status: "active", plan: "pro", billingInterval: "monthly", rate: 99,
  });
  const row = subscriptions.find(s => s.tenantId === tenant.id)!;
  const current = async () => (await api.platform.getSubscriptionByTenant(tenant.id))!;
  return { tenant, row, current, plan: await api.platform.getPlan(row.planId) };
}

it("preserves a real deadline but renews a retired automatic period on confirmed terms today", async () => {
  const { tenant, row, current, plan } = await fixture("retired-period");
  const agreed = await fixture("agreed-period");
  const end = "2028-02-01T07:00:00Z";
  const imported = { billingInterval: null, currency: null, rate: null, anchorDate: null, billableFrom: null,
    startsAt: "2028-01-02T07:00:00Z", currentPeriodStartsAt: "2028-01-02T07:00:00Z", periodStart: "2028-01-02",
    currentPeriodEndsAt: end, renewsAt: end, periodEnd: "2028-02-01" };
  Object.assign(agreed.row, imported);
  Object.assign(row, imported, { legacyManualAccess: true });
  const basic = await api.platform.getPlan("plan_basic");
  const terms = { planId: basic.id, planRevision: basic.revision, billingInterval: "monthly" as const, rate: basic.monthlyPrice,
    revision: row.revision, reason: "Owner approved Basic" };
  const today = { operation: "renew" as const, ...terms, expectedPeriodStart: "2028-01-31", expectedPeriodEnd: "2028-02-29", expectedEarly: false };
  expect((await current()).access).toMatchObject({ mode: "review", reason: "legacy_terms", endsAt: null });
  const review = await api.platform.retirementImpact(plan.id);
  expect(review.companies.find(c => c.id === agreed.tenant.id)).toMatchObject({
    companyCode: agreed.tenant.companyCode, sales: "unchanged", deadline: null, menuStops: true,
  });
  expect(review.companies.find(c => c.id === tenant.id)).toMatchObject({
    companyCode: tenant.companyCode, sales: "deadline", deadline: end, menuStops: true,
  });
  const retired = await api.platform.updatePlan(plan.id, { revision: plan.revision, active: false, reason: "Retire",
    retirement: { token: review.token, confirmed: true } });
  try {
    expect(renewal(await agreed.current(), "monthly")).toMatchObject({ early: true, start: "2028-02-01" });
    await expect(api.platform.changeSubscription(agreed.tenant.id, agreed.row.id, { ...today, revision: agreed.row.revision }))
      .rejects.toMatchObject({ field: "planId" });
    const before = await current();
    expect(before).not.toHaveProperty("legacyManualAccess");
    expect(before.access).toMatchObject({ mode: "warning", reason: "renewal", endsAt: end });
    expect(renewal(before, "monthly")).toEqual({ early: false, start: "2028-01-31", end: "2028-02-29" });
    await expect(api.platform.changeSubscription(tenant.id, row.id, { operation: "change-plan", ...terms }))
      .rejects.toMatchObject({ field: "servicePeriod" });
    await expect(api.platform.changeSubscription(tenant.id, row.id, { ...today, expectedEarly: true }))
      .rejects.toMatchObject({ field: "expectedPeriodStart" });
    expect(await api.platform.changeSubscription(tenant.id, row.id, today)).toMatchObject({
      periodStart: "2028-01-31", periodEnd: "2028-02-29", rate: 49, planId: basic.id, access: { mode: "full" },
    });
    expect(await api.platform.listInvoices(tenant.id)).toHaveLength(0);
  } finally {
    await api.platform.updatePlan(plan.id, { revision: retired.revision, active: true, reason: "Restore" });
  }
});

it("blocks issue and replacement during a billing pause without disturbing existing receipts or service evidence", async () => {
  const { tenant, row, current, plan } = await fixture("billing-hold");
  const input: InvoiceInput = { tenantId: tenant.id, subscriptionId: row.id, termsVersion: row.revision, currency: "ILS",
    billingInterval: "monthly", rate: 99, amount: 99, periodStart: "2028-01-31", periodEnd: "2028-02-29", dueDate: "2028-02-05" };
  const first = await api.platform.createInvoice(input);
  const issued = (await api.admin.overview()).issued;
  const logs = await api.platform.listAuditLogs({ tenantId: tenant.id });
  row.billingStatus = "paused";
  const paused = await current();
  expect(invoiceAllowed(tenant, { ...paused, billableFrom: input.periodStart }, plan)).toBe(false);
  expect(paused).toMatchObject({ billableFrom: null, priorPeriods: [], access: { reason: "paused" } });
  for (const candidate of [
    { ...input, periodStart: "2028-02-29", periodEnd: "2028-03-31" },
    { ...input, replacesInvoiceId: first.id, replacesRevision: first.revision, correctionReason: "Correct note" },
  ]) {
    await expect(api.platform.createInvoice(candidate)).rejects.toMatchObject({ field: "subscriptionId" });
    expect(await api.platform.listInvoices(tenant.id)).toEqual([first]);
    expect(await api.platform.listAuditLogs({ tenantId: tenant.id })).toEqual(logs);
    expect((await api.admin.overview()).issued).toBe(issued);
  }
  const paid = await api.platform.changeInvoice(first.id, { operation: "pay", revision: 1, amount: 99,
    paymentMethod: "bank", paymentReference: "BILLING-HOLD-1", paidAt: input.periodStart });
  expect(paid.status).toBe("paid");
  const reversed = await api.platform.changeInvoice(first.id, { operation: "reverse-payment", revision: paid.revision, reason: "Wrong reference" });
  const resumed = await api.platform.changeSubscription(tenant.id, row.id, { operation: "resume", revision: 1, reason: "Reviewed" });
  expect(resumed.billableFrom).toBe(input.periodStart);
  const replacement = await api.platform.createInvoice({ ...input, termsVersion: resumed.revision, replacesInvoiceId: first.id,
    replacesRevision: reversed.revision, correctionReason: "Correct note" });
  expect(Number(replacement.invoiceNumber.slice(-4))).toBe(Number(first.invoiceNumber.slice(-4)) + 1);
});
