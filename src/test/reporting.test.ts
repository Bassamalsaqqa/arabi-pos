import { expect, it } from "vitest";
import type { Order } from "@/types";
import { orders, expenses } from "@/services/api/mockData";
import { reportsApi } from "@/services/api/reports";
import { ordersApi } from "@/services/api/orders";
import { addDays, storeDay, isRangeValid } from "@/utils/storeTime";

it("rejects non-calendar dates passed in the report URL", () => {
  for (const from of ["3", "Jan 3", "2025-02-29", "2024-02-29T12:00:00Z", ""]) {
    expect(isRangeValid({ from, to: "2025-04-01" })).toBe(false);
  }
  expect(isRangeValid({ from: "2024-01-01", to: "2024-12-31" })).toBe(true);
  expect(isRangeValid({ from: "2024-01-01", to: "2025-01-01" })).toBe(false);
});

it("uses the Hebron day and signed snapshot amounts for both reports and history", async () => {
  const at = "2025-07-10T21:20:00Z";
  const date = "2025-07-11";
  expect(storeDay(undefined, at)).toBe(date);
  expect(addDays(date, -1)).toBe("2025-07-10");
  const sale: Order = {
    id: "S1", storeId: "store_1", cashierId: "user", receiptNumber: "S1", createdAt: at, status: "partially_refunded",
    items: [{ id: "S1-1", productId: "milk", name: "Milk", nameAr: "حليب", unitPrice: 10, quantity: 2, lineTotal: 20,
      modifiers: [], unitCostSnapshot: 4, discountShare: 2, orderDiscountShare: 2 }],
    total: 18, subtotal: 20, discount: 2, orderDiscount: { type: "fixed", reasonCode: "promotion", value: 2 },
    payments: [{ id: "x", method: "cash", amount: 8 }, { id: "y", method: "store_credit", amount: 10 }],
  };
  const returned: Order = { ...sale, id: "R1", receiptNumber: "R1", refundOfOrderId: sale.id, total: -9,
    items: [{ ...sale.items[0], quantity: -1, lineTotal: -9, discountShare: 0, returnDisposition: "waste" }],
    payments: [{ id: "z", method: "cash", amount: -9 }] };
  orders.push(sale, returned);
  expenses.push({ id: "expense", storeId: "store_1", amount: 3, paymentMethod: "card", createdAt: at,
    category: "Supplies", createdByUserId: "user" });
  try {
    const report = await reportsApi.range(date, date);
    expect(report.summary).toMatchObject({ grossSales: 18, netSales: 9, grossMargin: 1, estimatedProfit: -2, orderCount: 1,
      refundCount: 1, cashReceived: 8, creditRedeemed: 10, expenseAmount: 3 });
    expect((await reportsApi.entries(date, date, "expense")).rows).toMatchObject([{ label: "Supplies", amount: 3, method: "card" }]);
    expect(report.hours[0].hour).toBe("00:00");
    expect(report.current).toBeNull();
    expect(report.products[0].sales).toBe(9);
    expect(report.payments.find(p => p.method === "store_credit")?.amount).toBe(10);
    expect((await reportsApi.daily(date)).summary).toEqual(report.summary);
    const filter = { from: date, to: date, limit: 1, search: "حليب", method: "cash" as const };
    const first = await ordersApi.page(filter);
    expect(first.control).toEqual({ receipts: 2, matchedAmount: -1, netSales: 9 });
    const last = await ordersApi.page(filter, first.nextCursor!);
    expect(last.rows[0].id).not.toBe(first.rows[0].id);
    expect(last.nextCursor).toBeNull();
    for (const file of [await reportsApi.csv(date), await reportsApi.rangeCsv(date, date)]) {
      expect(file.content).toContain('"grossSales","18.00"');
      expect(file.content).toContain('"discountAmount","2.00"');
      expect(file.content).toContain('"refundAmount","9.00"');
      expect(file.content).toContain('"netSales","9.00"');
    }
    returned.items[0] = { ...returned.items[0], id: "Z1", name: "Apple", nameAr: undefined };
    expect((await reportsApi.range(date, date)).products[0]).toMatchObject({ name: "Apple", nameAr: undefined, sales: 9 });
    // A legacy API can request restock even when nothing went back on the shelf.
    Object.assign(returned.items[0], { returnDisposition: "restock", stockTracked: false });
    expect((await reportsApi.daily(date)).summary.grossMargin).toBe(1);
    returned.items[0].stockTracked = true;
    expect((await reportsApi.daily(date)).summary.grossMargin).toBe(5);
    sale.items[0].unitCostSnapshot = null;
    expect((await reportsApi.daily(date)).estimatedProfit).toBeNull();
  } finally {
    orders.splice(-2);
    expenses.pop();
  }
});
