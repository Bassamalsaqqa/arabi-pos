import { expect, it } from "vitest";
import { cashSessionsApi } from "@/services/api/cashSessions";
import { cashSessions, customerDebts, STORE_ID, supplierBills } from "@/services/api/mockData";
import { reportsApi } from "@/services/api/reports";
import type { CustomerDebt, SupplierBillPayment } from "@/types";

it("filters to signed cash collections before paging and keeps the all-method figure", async () => {
  const day = "2020-10-04";
  const cash: CustomerDebt = {
    id: "cash", storeId: STORE_ID, customerId: "buyer", customerName: "رنا", type: "payment", amount: 5,
    source: "collection", method: "cash", createdAt: day + "T10:00:00Z",
  };
  const rows: CustomerDebt[] = [
    cash,
    { ...cash, id: "return", source: "collection_reversal", type: "charge", reversalOfId: cash.id, createdAt: day + "T10:05:00Z" },
    ...Array.from({ length: 40 }, (_, i) => ({ ...cash, id: "part-" + i, amount: 0.5, createdAt: day + "T11:00:00Z" })),
    { ...cash, id: "bank", method: "transfer", amount: 7, createdAt: day + "T12:00:00Z" },
    { ...cash, id: "card", method: "card", amount: 2 },
    { ...cash, id: "unknown", source: undefined, method: undefined, amount: 1 },
    { ...cash, id: "other", storeId: "other-store" },
    { ...cash, id: "outside", createdAt: "2020-10-03T10:00:00Z" },
  ];
  customerDebts.push(...rows);
  try {
    const { summary } = await reportsApi.range(day, day);
    expect(summary).toMatchObject({ cashCollected: 20, transferCollected: 7, cardCollected: 2,
      unclassifiedCollected: 1, collections: 30, collectionCount: 45 });
    const first = await reportsApi.entries(day, day, "cash_collection");
    expect(first.rows).toHaveLength(40);
    expect(first.rows.every(row => row.method === "cash" && row.amount === 0.5)).toBe(true);
    expect(first.nextCursor).toBeTruthy();
    const last = await reportsApi.entries(day, day, "cash_collection", first.nextCursor!);
    expect(last.nextCursor).toBeNull();
    expect(last.rows).toMatchObject([
      { id: "return", documentId: "buyer", amount: -5, method: "cash", reversed: true },
      { id: "cash", documentId: "buyer", amount: 5, method: "cash", reversed: false },
    ]);
    expect((await reportsApi.entries(day, day, "collection")).rows[0]).toMatchObject({ id: "bank", amount: 7 });
  } finally {
    customerDebts.splice(-rows.length);
  }
});

it("keeps both supplier postings at net zero and shows the opposite cash effects in the same shift", async () => {
  const from = "2020-10-04";
  const to = "2020-10-05";
  const paidAt = from + "T18:00:00Z";
  const correctedAt = to + "T05:00:00Z";
  const cashSessionId = "cash-shift";
  const payment: SupplierBillPayment = {
    id: "paid", billId: "test-bill", amount: 10, paidAt, method: "cash", cashSessionId, createdByUserId: "owner",
  };
  cashSessions.push({ id: cashSessionId, storeId: STORE_ID, status: "closed", openingFloat: 100,
    openedByUserId: "owner", openedAt: paidAt, closedAt: to + "T06:00:00Z" });
  supplierBills.push({
    id: payment.billId, storeId: STORE_ID, supplierId: "supplier", supplierName: "مورد", invoiceNumber: "TEST-40",
    totalAmount: 40, paidAmount: 0, remainingAmount: 40, createdAt: paidAt, status: "unpaid",
    payments: [payment, { ...payment, id: "corrected", paidAt: correctedAt, amount: -10, reversalOfId: payment.id, note: "Duplicate" }],
  });
  try {
    expect((await reportsApi.range(from, from)).summary).toMatchObject({ supplierPaymentCount: 1, supplierPayments: 10 });
    expect((await reportsApi.range(to, to)).summary).toMatchObject({ supplierPaymentCount: 1, supplierPayments: -10 });
    expect((await reportsApi.range(from, to)).summary).toMatchObject({ supplierPaymentCount: 2, supplierPayments: 0 });
    expect((await reportsApi.entries(from, to, "supplier")).rows).toMatchObject([
      { id: "corrected", documentId: payment.billId, amount: -10, reversed: true },
      { id: payment.id, documentId: payment.billId, amount: 10, reversed: false },
    ]);
    const { stats, events } = await cashSessionsApi.report(cashSessionId);
    expect(stats).toMatchObject({ supplierPayments: 0, expectedCash: 100, movementCount: 3 });
    expect(events).toMatchObject([
      { type: "opening_float", amount: 100 },
      { type: "supplier_payment", sourceType: "supplier_bill_payment", sourceId: payment.id, amount: -10 },
      { type: "supplier_payment_reversal", sourceType: "supplier_bill_reversal", sourceId: "corrected", amount: 10,
        reasonCode: "supplier_payment_reversal", reasonNote: "Duplicate", createdByUserId: "owner" },
    ]);
    expect(await cashSessionsApi.events(cashSessionId, true)).toEqual([]);
  } finally {
    supplierBills.pop();
    cashSessions.pop();
  }
});
