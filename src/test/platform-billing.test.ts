import { describe, expect, it, vi } from "vitest";
import type { InvoiceInput } from "@/types/platform";
import { anniversary } from "@/utils/billing";
import { addDays, storeDay } from "@/utils/storeTime";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";

async function makeTenant(suffix: string, status: "active" | "trial" = "active") {
  const res = await api.admin.createTenant({
    name: `Co ${suffix}`,
    companyCode: `co-${suffix}`,
    ownerName: "Owner", ownerEmail: suffix + "@example.test", billingInterval: "monthly", rate: 49,
    ownerUsername: `owner-${suffix}`,
    ownerPassword: "owner1",
    branchName: "Main",
    plan: "basic",
    status,
  });
  return res.tenant;
}

describe("platform billing", () => {
  it("keeps manual access through a note and rejects a hold or price without renewal", async () => {
    const tenant = await makeTenant("review-only");
    const row = subscriptions.find(s => s.tenantId === tenant.id)!;
    Object.assign(row, { legacyManualAccess: true, billingInterval: null, rate: null, anchorDate: null, currency: null,
      billableFrom: null, periodStart: "2027-04-01", periodEnd: "2027-05-01",
      currentPeriodStartsAt: "2027-04-01T07:00:00Z", currentPeriodEndsAt: "2027-05-01T07:00:00Z" });
    const note = await api.platform.changeSubscription(tenant.id, row.id, { operation: "edit", revision: 1,
      manualNote: "Call owner", reason: "Review" });
    expect(note.access).toMatchObject({ mode: "review", endsAt: null });
    const common = { revision: note.revision, reason: "Check dates first" };
    await expect(api.platform.changeSubscription(tenant.id, row.id, { ...common, operation: "edit", billingStatus: "overdue" }))
      .rejects.toMatchObject({ field: "servicePeriod" });
    const plan = await api.platform.getPlan(row.planId);
    await expect(api.platform.changeSubscription(tenant.id, row.id, { ...common, operation: "change-plan", planId: plan.id,
      planRevision: plan.revision, rate: plan.monthlyPrice, billingInterval: "monthly" })).rejects.toMatchObject({ field: "servicePeriod" });
    expect(await api.platform.getSubscriptionByTenant(tenant.id)).toMatchObject({ revision: note.revision,
      rate: null, access: { mode: "review", endsAt: null } });
  });

  it("keeps a prior paid anniversary at its own rate and refuses gaps", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2028-01-31T07:00:00Z"));
      const tenant = await makeTenant("previous-month");
      const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
      const plan = await api.platform.getPlan(sub.planId);
      const terms = { operation: "renew" as const, planId: plan.id, billingInterval: "monthly" as const, reason: "Renew" };
      const feb = await api.platform.changeSubscription(tenant.id, sub.id, { ...terms, revision: sub.revision, rate: plan.monthlyPrice,
        planRevision: plan.revision, expectedEarly: true, expectedPeriodStart: "2028-02-29", expectedPeriodEnd: "2028-03-31" });
      vi.setSystemTime(new Date("2028-04-01T07:00:00Z"));
      const updated = await api.platform.updatePlan(plan.id, { monthlyPrice: 55, reason: "New price", revision: plan.revision });
      try {
        const april = await api.platform.changeSubscription(tenant.id, sub.id, { ...terms, revision: feb.revision, rate: 55,
          planRevision: updated.revision, expectedEarly: false, expectedPeriodStart: "2028-04-01", expectedPeriodEnd: "2028-05-01" });
        const bill: InvoiceInput = { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: april.revision, rate: plan.monthlyPrice,
          amount: plan.monthlyPrice, currency: "ILS", billingInterval: "monthly", dueDate: "2028-04-15",
          periodStart: feb.periodStart, periodEnd: feb.periodEnd! };
        await expect(api.platform.createInvoice({ ...bill, rate: 55, amount: 55 })).rejects.toMatchObject({ field: "termsVersion" });
        await expect(api.platform.createInvoice({ ...bill, periodStart: "2028-03-31", periodEnd: "2028-04-01", overrideReason: "Gap" }))
          .rejects.toMatchObject({ field: "servicePeriod" });
        expect((await api.platform.createInvoice(bill)).rate).toBe(plan.monthlyPrice);
      } finally {
        await api.platform.updatePlan(plan.id, { monthlyPrice: plan.monthlyPrice, reason: "Restore", revision: updated.revision });
      }
    } finally { vi.useRealTimers(); }
  });

  it("creating a tenant creates a subscription and audit log", async () => {
    const t = await makeTenant(`s1-${Date.now()}`);
    const sub = await api.platform.getSubscriptionByTenant(t.id);
    expect(sub).not.toBeNull();
    expect(sub!.tenantId).toBe(t.id);
    const logs = await api.platform.listAuditLogs({ targetId: t.id });
    expect(logs.some((l) => l.action === "tenant.created")).toBe(true);
  });

  it("changing plan updates tenant + subscription + audit", async () => {
    const t = await makeTenant(`s2-${Date.now()}`);
    const before = (await api.platform.getSubscriptionByTenant(t.id))!;
    expect(before.planId).toBe("plan_basic");
    const plan = await api.platform.getPlan("plan_pro");
    await api.platform.changeSubscription(t.id, before.id, { operation: "change-plan", planId: plan.id,
      planRevision: plan.revision, billingInterval: "monthly", rate: plan.monthlyPrice, revision: before.revision, reason: "Growth" });
    const after = (await api.platform.getSubscriptionByTenant(t.id))!;
    expect(after.planId).toBe("plan_pro");
    expect(after.periodEnd).toBe(before.periodEnd);
    const tenants = await api.admin.listTenants();
    expect(tenants.find((x) => x.id === t.id)?.plan).toBe("pro");
    const logs = await api.platform.listAuditLogs({ targetId: before.id });
    expect(logs.some((l) => l.action === "plan.changed")).toBe(true);
  });

  it("locking access does not rewrite the subscription", async () => {
    const t = await makeTenant("lock-" + Date.now());
    const before = await api.platform.getSubscriptionByTenant(t.id);
    await api.admin.updateTenant(t.id, { status: "suspended", reason: "Shop closed" });
    const locked = await api.platform.getSubscriptionByTenant(t.id);
    expect(locked).toMatchObject({ revision: before!.revision, status: before!.status, access: { reason: "account_locked" } });
    expect((await api.admin.company(t.id)).tenant.status).toBe("suspended");
  });

  it("an early renewal keeps its anniversary and a stale tab can’t repeat it", async () => {
    const tenant = await makeTenant("replay-" + Date.now());
    const before = (await api.platform.getSubscriptionByTenant(tenant.id))!;
    const plan = await api.platform.getPlan(before.planId);
    const payload = {
      operation: "renew" as const, planId: before.planId, planRevision: plan.revision,
      expectedEarly: true, expectedPeriodStart: before.periodEnd!,
      expectedPeriodEnd: anniversary(before.periodEnd!, before.billingInterval!, before.anchorDate),
      rate: before.rate!, billingInterval: before.billingInterval!, revision: before.revision, reason: "Early renewal",
    };
    const change = () => api.platform.changeSubscription(tenant.id, before.id, payload);
    const next = await change();
    expect(next.periodStart).toBe(before.periodEnd);
    expect(next.anchorDate).toBe(before.anchorDate);
    await expect(change()).rejects.toMatchObject({ field: "revision" });
  });

  it("rejects ignored dates and missing renewal reviews, then protects the start of paid service", async () => {
    const tenant = await makeTenant("trial-" + Date.now(), "trial");
    const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
    const plan = await api.platform.getPlan(sub.planId);
    const terms = { planId: plan.id, planRevision: plan.revision, rate: plan.monthlyPrice, billingInterval: "monthly" as const,
      revision: sub.revision, reason: "Confirm service" };
    const start = storeDay();
    const reviewed = { expectedPeriodStart: start, expectedPeriodEnd: anniversary(start, "monthly"), expectedEarly: false };
    // @ts-expect-error An immediate plan command must reject renewal fields even for untyped callers.
    await expect(api.platform.changeSubscription(tenant.id, sub.id, { operation: "change-plan", ...terms, ...reviewed }))
      .rejects.toMatchObject({ field: "expectedPeriodStart" });
    // @ts-expect-error A renewal without its review must also fail at runtime.
    await expect(api.platform.changeSubscription(tenant.id, sub.id, { operation: "renew", ...terms }))
      .rejects.toMatchObject({ field: "expectedPeriodStart" });
    const confirmed = await api.platform.changeSubscription(tenant.id, sub.id, { operation: "renew", ...terms, ...reviewed });
    const bill: InvoiceInput = { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: confirmed.revision,
      rate: terms.rate, amount: terms.rate, currency: "ILS", billingInterval: "monthly", dueDate: start,
      periodStart: start, periodEnd: reviewed.expectedPeriodEnd };
    await expect(api.platform.createInvoice({ ...bill, periodStart: addDays(start, -1), overrideReason: "Include trial day" }))
      .rejects.toMatchObject({ field: "servicePeriod" });
    expect(await api.platform.listInvoices(tenant.id)).toHaveLength(0);
    await api.platform.createInvoice(bill);
  });

  it("keeps the agreed price through plan edits, pauses and reactivation", async () => {
    const tenant = await makeTenant("contract-" + Date.now());
    const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
    const plan = await api.platform.getPlan(sub.planId);
    const changed = await api.platform.updatePlan(plan.id, { monthlyPrice: 53.25, reason: "New price", revision: plan.revision });
    try {
      const paused = await api.platform.changeSubscription(tenant.id, sub.id, { operation: "pause", revision: sub.revision, reason: "Remodel" });
      expect(paused.access.mode).toEqual("restricted");
      const resumed = await api.platform.changeSubscription(tenant.id, sub.id, { operation: "resume", revision: paused.revision, reason: "Open" });
      expect(resumed.rate).toBe(sub.rate);
      expect(resumed.periodEnd).toBe(sub.periodEnd);
      await expect(api.platform.changeSubscription(tenant.id, sub.id, { operation: "renew", revision: resumed.revision, reason: "New terms",
        expectedEarly: true, expectedPeriodStart: resumed.periodEnd!,
        expectedPeriodEnd: anniversary(resumed.periodEnd!, "monthly", resumed.anchorDate),
        planId: plan.id, planRevision: changed.revision, billingInterval: "monthly", rate: changed.monthlyPrice })).rejects.toMatchObject({ field: "planId" });
    } finally {
      await api.platform.updatePlan(plan.id, { monthlyPrice: plan.monthlyPrice, reason: "Restore tariff", revision: changed.revision });
    }
  });

  async function draft(suffix: string): Promise<InvoiceInput> {
    const shop = await makeTenant(suffix + "-" + Date.now());
    const sub = (await api.platform.getSubscriptionByTenant(shop.id))!;
    return {
      tenantId: shop.id, subscriptionId: sub.id, termsVersion: sub.revision,
      rate: sub.rate!, billingInterval: sub.billingInterval!, amount: sub.rate!, currency: "ILS",
      periodStart: sub.periodStart, periodEnd: sub.periodEnd!, dueDate: storeDay(),
    };
  }

  it("blocks overlapping and zero-length periods, stale prices and unexplained overrides", async () => {
    const input = await draft("sales");
    const issue = api.platform.createInvoice;
    await expect(issue({ ...input, periodEnd: input.periodStart })).rejects.toMatchObject({ field: "periodEnd" });
    await expect(issue({ ...input, rate: 0 })).rejects.toMatchObject({ field: "termsVersion" });
    await expect(issue({ ...input, amount: 45 })).rejects.toMatchObject({ field: "overrideReason" });
    await issue(input);
    await expect(issue(input)).rejects.toMatchObject({ field: "periodStart" });
    expect(await api.platform.listInvoices(input.tenantId)).toHaveLength(1);
  });

  it("links corrections to void history, isolates shops and retains reasons", async () => {
    const first = await draft("first");
    const second = await draft("second");
    const old = await api.platform.createInvoice({ ...first, amount: 9.99, overrideReason: "Credit" });
    await api.platform.createInvoice(second);
    const current = await api.platform.createInvoice({ ...first, replacesInvoiceId: old.id,
      replacesRevision: old.revision, correctionReason: "Wrong store credit" });
    expect((await api.platform.invoice(old.id))).toMatchObject({ status: "void", replacedById: current.id });
    expect(current.replacesInvoiceId).toBe(old.id);
    await api.platform.changeInvoice(current.id, { operation: "void", revision: current.revision, reason: "Closure" });
    const list = await api.platform.listInvoices(first.tenantId);
    expect(list).toHaveLength(2);
    expect(list.every(row => row.tenantId === first.tenantId && row.status === "void")).toBe(true);
    const logs = await api.platform.listAuditLogs({ tenantId: first.tenantId });
    expect(logs.some(row => row.action === "invoice.voided" && row.reason === "Closure")).toBe(true);
    expect(logs.some(row => row.action === "invoice.created" && row.targetId === old.id)).toBe(true);
  });

  it("reconciles full payments, reversals and refunds to the event ledger", async () => {
    const input = await draft("ledger");
    const before = await api.admin.overview();
    const inv = await api.platform.createInvoice(input);
    const pay = (revision: number, amount = inv.amount) => api.platform.changeInvoice(inv.id, {
      operation: "pay", revision, amount, paymentReference: "A-1", paymentMethod: "bank", paidAt: input.dueDate,
    });
    await expect(pay(1, 3)).rejects.toMatchObject({ field: "amount" });
    const paid = await pay(1);
    await expect(pay(1)).rejects.toMatchObject({ field: "revision" });
    expect((await api.admin.overview()).collected).toBeCloseTo(before.collected + inv.amount);
    await expect(api.platform.changeInvoice(inv.id, { operation: "void", revision: paid.revision, reason: "Cannot void paid" }))
      .rejects.toMatchObject({ field: "invoiceId" });
    const reversed = await api.platform.changeInvoice(inv.id, { operation: "reverse-payment", revision: paid.revision, reason: "Wrong day" });
    expect((await api.admin.overview()).collected).toBeCloseTo(before.collected);
    const again = await pay(reversed.revision);
    const refunded = await api.platform.changeInvoice(inv.id, {
      operation: "refund", revision: again.revision, confirmed: true, amount: inv.amount, reason: "Business closed",
      paymentReference: "RF-1", paymentMethod: "bank", refundedAt: input.dueDate,
    });
    expect(refunded.events.map(e => e.kind)).toEqual(["issued", "payment", "payment_reversed", "payment", "refund"]);
    expect((await api.admin.overview()).collected).toBeCloseTo(before.collected);
    expect((await api.platform.listAuditLogs({ targetId: inv.id })).some(log => log.action === "invoice.paid")).toBe(true);
  });

  it("ties a payment to the original reversed receipt on a replacement invoice", async () => {
    const data = await draft("carry");
    const row = await api.platform.createInvoice(data);
    const payment = { operation: "pay" as const, revision: 1, paidAt: data.dueDate, amount: row.amount,
      paymentReference: "BANK-908", paymentMethod: "bank" as const };
    await api.platform.changeInvoice(row.id, payment);
    const corrected = await api.platform.changeInvoice(row.id, { operation: "reverse-payment", revision: 2, reason: "Wrong service month" });
    const replacement = await api.platform.createInvoice({ ...data, replacesInvoiceId: row.id,
      replacesRevision: corrected.revision, correctionReason: "Fix dates" });
    const reversalId = corrected.events[2].id;
    expect(replacement.priorPayment).toMatchObject({ reversalId, date: data.dueDate, reference: "BANK-908" });
    await expect(api.platform.changeInvoice(replacement.id, { ...payment, reversalId, paymentReference: "BANK-OTHER" }))
      .rejects.toMatchObject({ field: "reversalId" });
    const updated = await api.platform.changeInvoice(replacement.id, { ...payment, reversalId });
    expect(updated.events[1].relatedPaymentId).toBe(reversalId);
  });

  it("blocks duplicate refund transfers even when paying two bills with separate transfers", async () => {
    const data = await draft("refund");
    const first = await api.platform.createInvoice(data);
    const next = await api.platform.createInvoice({ ...data, periodStart: data.periodEnd,
      periodEnd: addDays(data.periodEnd, 65), overrideReason: "Longer term" });
    for (const row of [first, next]) {
      await api.platform.changeInvoice(row.id, { operation: "pay", paidAt: data.dueDate,
        revision: 1, paymentReference: row.id, paymentMethod: "bank", amount: row.amount });
    }
    const refund = (id: string, ref: string) => api.platform.changeInvoice(id, { operation: "refund", revision: 2,
      amount: data.amount, paymentMethod: "bank", paymentReference: ref, refundedAt: data.dueDate, reason: "Return", confirmed: true });
    await refund(first.id, "R-01");
    await expect(refund(next.id, " r-01 ")).rejects.toMatchObject({ field: "paymentReference" });
  });
});
