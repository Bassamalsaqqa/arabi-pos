import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";
import type { Subscription } from "@/types";
import type { InvoiceInput } from "@/types/platform";
import { serviceQuote } from "@/utils/billing";
import { storeDay } from "@/utils/storeTime";

const on = (day: string) => vi.setSystemTime(day + "T07:00:00Z");

async function activate(code: string) {
  const { tenant } = await api.admin.createTenant({
    companyCode: code, name: code, ownerName: "Owner", ownerUsername: "owner", ownerEmail: code + "@example.test",
    ownerPassword: "test-owner", branchName: "Main", status: "active", plan: "pro", billingInterval: "monthly", rate: 99,
  });
  return (await api.platform.getSubscriptionByTenant(tenant.id))!;
}

async function renew(sub: Subscription, start: string, end: string, early = false) {
  const plan = await api.platform.getPlan(sub.planId);
  return api.platform.changeSubscription(sub.tenantId, sub.id, {
    operation: "renew", reason: "Reviewed", revision: sub.revision, planId: plan.id, planRevision: plan.revision,
    rate: plan.monthlyPrice, billingInterval: "monthly", expectedEarly: early, expectedPeriodStart: start, expectedPeriodEnd: end,
  });
}

async function bookAhead(code: string) {
  const april = await activate(code);
  on("2028-04-02");
  const may = await renew(april, "2028-05-01", "2028-06-01", true);
  on("2028-04-03");
  return renew(may, "2028-06-01", "2028-07-01", true);
}

function bill(sub: Subscription, periodStart: string, periodEnd: string, rate = 99): InvoiceInput {
  return { tenantId: sub.tenantId, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: "monthly",
    rate, amount: rate, currency: "ILS", dueDate: storeDay(), periodStart, periodEnd };
}

async function deny(sub: Subscription, input: InvoiceInput) {
  const { tenantId } = sub;
  const ledger = async () => {
    const { issued, overdue, collected } = await api.admin.overview();
    return [issued, overdue, collected, await api.platform.listInvoices(tenantId), await api.platform.listAuditLogs({ tenantId })];
  };
  expect(serviceQuote(sub, input.periodStart, input.periodEnd)).toBeUndefined();
  const before = await ledger();
  await expect(api.platform.createInvoice(input)).rejects.toMatchObject({ field: "servicePeriod" });
  expect(await ledger()).toEqual(before);
}

describe("paid service in the invoice preview and demo ledger", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); on("2028-04-01"); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the original exact period and legal adjustments without turning a late extension into continuous service", async () => {
    const april = await activate("extension-gap");
    on("2028-06-02");
    const sub = await api.platform.changeSubscription(april.tenantId, april.id, {
      operation: "extend", currentPeriodEndsAt: "2028-07-01", revision: april.revision, reason: "Restore access",
    });
    expect(sub.billableFrom).toBe("2028-06-02");
    expect(serviceQuote(sub, "2028-04-01")).toMatchObject({ periodEnd: "2028-05-01", rate: 99 });
    await deny(sub, bill(sub, "2028-05-01", "2028-06-01"));
    await deny(sub, { ...bill(sub, "2028-04-01", "2028-07-01"), overrideReason: "Extended" });
    const old = await api.platform.createInvoice(bill(sub, "2028-04-01", "2028-05-01"));
    await deny(sub, { ...bill(sub, "2028-05-20", "2028-06-12"), replacesInvoiceId: old.id, replacesRevision: old.revision,
      correctionReason: "Change dates", overrideReason: "Partial" });
    expect(await api.platform.invoice(old.id)).toMatchObject({ status: "issued", revision: 1, events: [{ kind: "issued" }] });
    const partial = await api.platform.createInvoice({ ...bill(sub, "2028-06-02", "2028-07-01"), amount: 80, overrideReason: "Partial" });
    expect(Number(partial.invoiceNumber.slice(-4))).toBe(Number(old.invoiceNumber.slice(-4)) + 1);
    await api.platform.createInvoice(bill(sub, "2028-07-01", "2028-08-01"));
    on("2028-07-02");
    const july = await renew(sub, "2028-07-02", "2028-08-02");
    await deny(july, { ...bill(july, "2028-04-01", "2028-07-01"), overrideReason: "Replayed" });
  });

  it("drops every early snapshot cut by cancellation, including the next full month", async () => {
    const june = await bookAhead("early-cancel");
    on("2028-04-10");
    const cancelled = await api.platform.changeSubscription(june.tenantId, june.id, {
      operation: "cancel", revision: june.revision, reason: "Closed",
    });
    on("2028-07-02");
    const july = await renew(cancelled, "2028-07-02", "2028-08-02");
    expect(july.priorPeriods).toEqual([]);
    await deny(july, bill(july, "2028-04-01", "2028-05-01"));
    await deny(july, bill(july, "2028-05-01", "2028-06-01"));
    await api.platform.createInvoice(bill(july, "2028-07-02", "2028-08-02"));
  });

  it("does not expose scheduled service from an imported cancellation or a snapshot spanning the boundary", async () => {
    const june = await bookAhead("imported-cancel");
    const row = subscriptions.find(s => s.id === june.id)!;
    row.cancelledAt = "2028-04-10T07:00:00Z";
    on("2028-07-02");
    const july = await renew(june, "2028-07-02", "2028-08-02");
    await deny(july, bill(july, "2028-05-01", "2028-06-01"));
    const stale = { ...july, priorPeriods: [{ periodStart: "2028-06-01", periodEnd: "2028-08-01",
      rate: 99, billingInterval: "monthly" as const, anchorDate: "2028-04-01" }] };
    expect(serviceQuote(stale, "2028-06-01")).toBeUndefined();
  });

  it("never restores a superseded price when the next activation moves the billing boundary", async () => {
    const june = await bookAhead("early-reprice");
    on("2028-04-10");
    const plan = await api.platform.getPlan(june.planId);
    const next = await api.platform.updatePlan(plan.id, { monthlyPrice: 115, revision: plan.revision, reason: "New tariff" });
    try {
      const changed = await api.platform.changeSubscription(june.tenantId, june.id, {
        operation: "change-plan", planId: plan.id, planRevision: next.revision, revision: june.revision,
        billingInterval: "monthly", rate: 115, reason: "Confirmed",
      });
      on("2028-06-05");
      expect(serviceQuote(changed, "2028-05-01", "2028-06-01")?.rate).toBe(115);
      on("2028-07-02");
      const july = await renew(changed, "2028-07-02", "2028-08-02");
      await deny(july, bill(july, "2028-05-01", "2028-06-01"));
      expect(july.priorPeriods).toMatchObject([{ periodStart: "2028-06-01", periodEnd: "2028-07-01", rate: 115 }]);
      await api.platform.createInvoice(bill(july, "2028-06-01", "2028-07-01", 115));
    } finally {
      await api.platform.updatePlan(plan.id, { monthlyPrice: plan.monthlyPrice, revision: next.revision, reason: "Restore" });
    }
  });
});
