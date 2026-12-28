import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import type { PlatformInvoice } from "@/types";
import type { InvoiceInput } from "@/types/platform";
import { companyBalance, inBalance } from "@/utils/companyBalance";

const day = (date: string) => vi.setSystemTime(new Date(date + "T09:00:00Z"));

async function draft(code: string): Promise<InvoiceInput> {
  const { tenant } = await api.admin.createTenant({
    companyCode: code, name: "Demo", ownerEmail: code + "@example.test", ownerName: "Owner", ownerUsername: "owner",
    ownerPassword: "test-only", plan: "pro", status: "active", billingInterval: "monthly", rate: 99, branchName: "A",
  });
  const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
  return { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: "monthly",
    amount: 99, rate: 99, currency: "ILS", periodStart: sub.periodStart, periodEnd: sub.periodEnd!, dueDate: sub.periodStart };
}

describe("company invoices and actual collections", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("counts only open ILS once across branches and reconciles the net across pages, even when zero", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    day("2028-01-10");
    const input = await draft("balance-demo");
    const { tenantId } = input;
    await api.admin.createTenantStore(tenantId, { name: "B" });
    const late = await api.platform.createInvoice({ ...input, amount: 49, overrideReason: "Discount" });
    const current = await api.platform.createInvoice({ ...input, periodStart: "2028-02-10", periodEnd: "2028-03-10", dueDate: "2028-01-25" });
    const returned = await api.platform.createInvoice({ ...input, periodStart: "2028-03-10", periodEnd: "2028-04-10" });
    const received = await api.platform.changeInvoice(returned.id, { operation: "pay", revision: 1, paidAt: "2028-01-10",
      amount: 99, paymentMethod: "cash", paymentReference: "P1" });
    day("2028-01-11");
    await api.platform.changeInvoice(returned.id, { operation: "refund", revision: 2, confirmed: true, refundedAt: "2028-01-11",
      amount: 99, paymentMethod: "cash", paymentReference: "R1", reason: "Service cancelled" });
    const invoices = await api.platform.listInvoices(tenantId);
    expect(companyBalance(invoices, tenantId)).toMatchObject({ open: 148, current: 99, pastDue: 49, undated: 0 });
    expect(invoices.filter(row => inBalance(row, "open")).map(row => row.id).sort()).toEqual([current.id, late.id].sort());
    const extras: PlatformInvoice[] = [
      { ...current, tenantId: "elsewhere" }, { ...current, currency: "USD" }, { ...current, status: "draft" },
      { ...current, status: "paid", collectionReview: true }, { ...current, status: "void" },
      { ...current, amount: 0.1, dueDate: null }, { ...current, amount: 0.2, dueDate: "2028-01-11" },
    ];
    expect(companyBalance([...invoices, ...extras], tenantId)).toEqual({
      open: 148.3, current: 99.2, pastDue: 49, undated: 0.1, disputed: 99, voided: 99,
    });
    const start = await api.platform.collections({ tenantId, limit: 1 });
    expect(start).toMatchObject({ from: "2028-01-01", to: "2028-01-11", count: 2, collected: 0, company: { id: tenantId } });
    expect(start.rows).toMatchObject([{ kind: "refund", date: "2028-01-11", amount: -99,
      relatedPaymentId: received.events[1].id, invoiceId: returned.id }]);
    expect(start.rows[0]).not.toHaveProperty("reference");
    const before = start.nextCursor!;
    const last = await api.platform.collections({ tenantId, before, limit: 1 });
    expect(last).toMatchObject({ count: 2, collected: 0, nextCursor: null, rows: [{ kind: "payment", date: "2028-01-10", amount: 99 }] });
    expect((await api.platform.collections({})).collected).toBe((await api.admin.overview()).collected);
    await expect(api.platform.collections({ tenantId, from: "2028-01-10", to: "2028-01-10" })).resolves.toMatchObject({ collected: 99 });
    await expect(api.platform.collections({ tenantId, from: "2028-01-11", to: "2028-01-11" })).resolves.toMatchObject({ collected: -99 });
    for (const invalid of [{ before }, { tenantId, before: "unknown" }, { tenantId, before, from: "2028-01-09", to: start.to },
      { tenantId, limit: 51 }, { tenantId: "missing" }, { from: "2027-12-01", to: "2028-01-01" }, { to: "2028-01-01" },
      { from: "2028-01-11", to: "2028-01-12" }]) {
      await expect(api.platform.collections(invalid)).rejects.toThrow();
    }
  });

  it("includes the reversed payment on a void original and its linked replacement only on the original receipt day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    day("2028-04-30");
    const input = await draft("carry-demo");
    const { tenantId } = input;
    const first = await api.platform.createInvoice(input);
    const payment = { operation: "pay" as const, amount: 99, revision: 1, paidAt: input.dueDate,
      paymentMethod: "bank" as const, paymentReference: "Original" };
    await api.platform.changeInvoice(first.id, payment);
    day("2028-05-01");
    const reversed = await api.platform.changeInvoice(first.id, { revision: 2, operation: "reverse-payment", reason: "Wrong period" });
    expect(companyBalance(await api.platform.listInvoices(tenantId), tenantId)).toMatchObject({ open: 99, pastDue: 99 });
    const next = await api.platform.createInvoice({ ...input, replacesInvoiceId: first.id, replacesRevision: 3,
      correctionReason: "Correct period", dueDate: "2028-05-01" });
    const reversalId = reversed.events[2].id;
    const linked = await api.platform.changeInvoice(next.id, { ...payment, reversalId });
    expect(companyBalance(await api.platform.listInvoices(tenantId), tenantId)).toMatchObject({ open: 0, voided: 99 });
    expect(await api.platform.collections({ tenantId })).toMatchObject({ collected: 0, rows: [] });
    await api.platform.changeInvoice(next.id, { operation: "refund", revision: 2, confirmed: true, refundedAt: "2028-05-01",
      amount: 99, paymentMethod: "cash", paymentReference: "Return", reason: "Cancelled" });
    expect(await api.platform.collections({ tenantId })).toMatchObject({ count: 1, collected: -99, rows: [
      { kind: "refund", method: "cash", relatedPaymentId: linked.events[1].id, amount: -99 },
    ] });
    const april = await api.platform.collections({ tenantId, from: "2028-04-01", to: "2028-04-30" });
    expect(april).toMatchObject({ count: 3, collected: 99 });
    expect(april.rows.find(row => row.invoiceId === next.id)).toMatchObject({
      date: "2028-04-30", method: "bank", relatedInvoiceId: first.id, relatedPaymentId: reversalId, amount: 99,
    });
    expect(april.rows.find(row => row.kind === "payment_reversed")?.amount).toBe(-99);
  });
});
