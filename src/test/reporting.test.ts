import { expect, it } from "vitest";
import type { Order } from "@/types";
import { orders, expenses, stockMovements } from "@/services/api/mockData";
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

it("keeps signed inventory losses separate from expenses, returns and opening stock across branch days", async () => {
  const date = "2025-07-11";
  const at = "2025-07-10T21:20:00Z";
  const base = { storeId: "store_1", productId: "bread", productName: "Bread", createdAt: at,
    unitCostSnapshot: 1.25, referenceType: "manual", delta: -1 };
  const start = stockMovements.length;
  stockMovements.push(
    { ...base, id: "1", reason: "damage" },
    { ...base, id: "2", reason: "waste", delta: -2, note: "Expired" },
    { ...base, id: "3", reason: "correction", referenceType: "opening", delta: 100 },
    { ...base, id: "4", reason: "damage", storeId: "store_2", unitCostSnapshot: null },
    { ...base, id: "5", reason: "return", delta: 1 },
    { ...base, id: "6", reason: "correction", createdAt: "2025-07-10T20:59:00Z", delta: 1 },
  );
  expenses.push({ id: "supplies", storeId: base.storeId, amount: 1, paymentMethod: "card",
    createdAt: at, category: "Supplies", createdByUserId: "user" });
  try {
    const daily = await reportsApi.daily(date);
    expect(daily).toMatchObject({ estimatedProfit: -1, inventoryLosses: 3.75, estimatedProfitAfterLosses: -4.75 });
    const range = await reportsApi.range(date, date);
    expect(range.summary).toEqual(daily.summary);
    expect(range.comparison?.summary).toMatchObject({ inventoryLosses: -1.25, estimatedProfitAfterLosses: 1.25 });
    expect(range.comparison?.changes.inventoryLosses).toBe(400);
    expect((await reportsApi.csv(date)).content).toContain('"estimatedProfitAfterLosses","-4.75"');
    expect((await reportsApi.rangeCsv("2025-07-10", date)).content).toContain('"inventoryLosses","2.50"');

    stockMovements.push({ ...base, id: "7", reason: "correction", referenceType: "stock_count", unitCostSnapshot: null });
    expect(await reportsApi.daily(date)).toMatchObject({ inventoryLosses: null, estimatedProfitAfterLosses: null, estimatedProfit: -1 });
    expect((await reportsApi.rangeCsv(date, date)).content).toContain('"estimatedProfitAfterLosses",""');
  } finally {
    stockMovements.splice(start);
    expenses.pop();
  }
});

it.each([
  { shop: "bakery", sales: 17.5, cost: 6.25, loss: 3.75, profit: 7.5 },
  { shop: "market", sales: 56.6, cost: 36.4, loss: 11, profit: 9.2 },
])("reconciles $shop sales with saved losses and gains", async ({ shop, sales, cost, loss, profit }) => {
  const date = "2025-02-05";
  const createdAt = date + "T12:00:00Z";
  const storeId = "store_1";
  const start = stockMovements.length;
  const base = { storeId, createdAt, productId: "bread", productName: "Bread", unitCostSnapshot: 1.25, referenceType: "manual" };
  if (shop === "bakery") {
    stockMovements.push({ ...base, id: "broken", reason: "damage", delta: -1 },
      { ...base, id: "expired", reason: "waste", delta: -2 });
  } else {
    const count = { ...base, referenceType: "stock_count", reason: "correction" as const };
    stockMovements.push({ ...count, id: "boxes", productId: "box", delta: -2, unitCostSnapshot: 6.25 },
      { ...count, id: "pieces", productId: "piece", delta: 2, unitCostSnapshot: 0.75 });
  }
  orders.push({ storeId, createdAt, id: shop, receiptNumber: shop, cashierId: "user", status: "completed",
    total: sales, subtotal: sales, discount: 0, payments: [{ id: "cash", method: "cash", amount: sales }],
    items: [{ id: shop, productId: shop, name: shop, quantity: 1, unitPrice: sales, lineTotal: sales,
      unitCostSnapshot: cost, modifiers: [] }] });
  try {
    const summary = (await reportsApi.daily(date)).summary;
    expect(summary).toMatchObject({ grossMargin: shop === "bakery" ? 11.25 : 20.2, inventoryLosses: loss,
      expenseAmount: 0, estimatedProfitAfterLosses: profit });
    expect((await reportsApi.range(date, date)).summary).toEqual(summary);
  } finally {
    orders.pop();
    stockMovements.splice(start);
  }
});
