import { expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { platformInvoices } from "@/services/api/mockData";
import type { InvoiceDetails, InvoiceInput } from "@/types/platform";

const january = new Date("2028-01-31T09:00:00Z");
const february = new Date("2028-01-31T22:30:00Z"); // February 1 in Hebron

async function imported(code: string, method = "bank") {
  const { tenant } = await api.admin.createTenant({
    name: code, companyCode: code, ownerName: "Owner", ownerUsername: "owner", ownerPassword: "test-only",
    ownerEmail: code + "@example.test", branchName: "Main", status: "active", plan: "pro", billingInterval: "monthly", rate: 99,
  });
  const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
  const draft: InvoiceInput = {
    tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, rate: 99, amount: 99, currency: "ILS",
    billingInterval: "monthly", periodStart: sub.periodStart, periodEnd: sub.periodEnd!, dueDate: "2028-02-05",
  };
  const legacy: InvoiceDetails = {
    ...draft, id: code, invoiceNumber: "OLD-" + code, termsVersion: null, rate: null, billingInterval: null,
    revision: 1, issueDate: "2028-01-30", issuedAt: "2028-01-30T09:00:00Z", periodStart: "2028-01-30",
    status: "paid", asOf: "2028-01-31", paidAt: "2028-01-31", paymentMethod: method, conflict: false, collectionReview: false,
    events: [{ id: "payment-" + code, kind: "payment", amount: 99, currency: "ILS", date: "2028-01-31",
      method, reference: null, actorAdminId: null, recordedAt: january.toISOString() }],
  };
  platformInvoices.push(legacy);
  return { legacy, draft };
}

async function correct({ legacy, draft }: Awaited<ReturnType<typeof imported>>) {
  const reversed = await api.platform.changeInvoice(legacy.id, { operation: "reverse-payment", revision: 1, reason: "Fix period" });
  const next = await api.platform.createInvoice({ ...draft, replacesInvoiceId: legacy.id,
    replacesRevision: reversed.revision, correctionReason: "Agreed period" });
  return { next, reversalId: reversed.events[1].id };
}

it("records one explicitly verified bank transfer against its own replacement on the imported day", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(january);
    const before = (await api.admin.overview()).collected;
    const source = await imported("legacy-january");
    const other = await imported("legacy-other");
    const cash = await imported("legacy-cash", "cash");
    const original = (await api.platform.invoice(source.legacy.id)).events[0];
    vi.setSystemTime(february);
    const current = (await api.admin.overview()).collected;
    const { next, reversalId } = await correct(source);
    const foreign = await correct(other);
    expect((await correct(cash)).next.priorPayment).toBeNull();
    expect(next).toMatchObject({ status: "issued", issueDate: "2028-02-01", priorPayment: {
      reversalId, date: "2028-01-31", method: "bank", reference: null, requiresBankEvidence: true, originalNumber: source.legacy.invoiceNumber,
    } });
    const ordinary = { operation: "pay" as const, revision: 1, amount: 99, paidAt: "2028-01-31",
      paymentMethod: "bank" as const, paymentReference: " BANK-551 " };
    const verified = { ...ordinary, reversalId, bankEvidenceVerified: true as const };
    const pay = api.platform.changeInvoice;
    await expect(pay(next.id, ordinary)).rejects.toMatchObject({ field: "paidAt" });
    await expect(pay(next.id, { ...ordinary, reversalId })).rejects.toMatchObject({ field: "bankEvidenceVerified" });
    await expect(pay(next.id, { ...verified, paymentReference: "  " })).rejects.toMatchObject({ field: "paymentReference" });
    await expect(pay(next.id, { ...verified, paymentReference: "\u200B" })).rejects.toMatchObject({ field: "paymentReference" });
    await expect(pay(next.id, { ...verified, reversalId: foreign.reversalId })).rejects.toMatchObject({ field: "reversalId" });
    await expect(pay(next.id, { ...verified, paidAt: "2028-02-01" })).rejects.toMatchObject({ field: "reversalId" });
    await expect(pay(next.id, { ...verified, paymentMethod: "card" })).rejects.toMatchObject({ field: "reversalId" });
    await expect(pay(next.id, { ...verified, amount: 98.99 })).rejects.toMatchObject({ field: "amount" });
    const paid = await pay(next.id, verified);
    expect(paid.events).toHaveLength(2);
    expect(paid.events[1]).toMatchObject({ reference: "BANK-551", date: original.date, relatedPaymentId: reversalId });
    expect((await api.platform.invoice(source.legacy.id)).events[0]).toEqual(original);
    await expect(pay(next.id, verified)).rejects.toMatchObject({ field: "revision" });
    const audit = await api.platform.listAuditLogs({ targetId: next.id, action: "invoice.paid" });
    expect(audit).toHaveLength(1);
    expect(audit[0].after).toMatchObject({ eventId: paid.events[1].id, reasonCode: "verified_legacy_bank_transfer" });
    expect(JSON.stringify(audit)).not.toContain("BANK-551");
    const later = await api.platform.createInvoice({ ...source.draft, periodStart: "2028-02-29", periodEnd: "2028-03-31" });
    await expect(pay(later.id, { ...ordinary, paidAt: "2028-02-01", paymentReference: "bank-551" }))
      .rejects.toMatchObject({ field: "paymentReference" });
    expect((await api.admin.overview()).collected).toBe(current);
    vi.setSystemTime(january);
    expect((await api.admin.overview()).collected).toBe(before + 99);
  } finally { vi.useRealTimers(); }
});
