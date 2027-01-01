import { beforeEach, expect, it } from "vitest";
import { addProductLine } from "@/features/pos/utils/cart";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { postedBalance } from "@/features/stock-counts/counts";
import { orders, products, stockCounts, stockMovements, STORE_ID } from "@/services/api/mockData";
import { ordersApi } from "@/services/api/orders";
import { stockCountsApi as counts } from "@/services/api/stockCounts";

beforeEach(() => {
  orders.length = stockCounts.length = stockMovements.length = 0;
  const base = { storeId: STORE_ID, categoryId: "drinks", active: true, price: 3.5, cost: 2,
    trackStock: true, stockQty: 10, unit: "piece" as const, modifierGroupIds: [] };
  products.splice(0, products.length, { ...base, id: "a", name: "Water", barcode: "001" },
    { ...base, id: "b", name: "Milk", barcode: "002" });
});

it("posts one shortage from a spot count while preserving the later sale, including on retry", async () => {
  const count = await counts.create({ type: "cycle", name: "Water", productIds: ["a"] });
  const input = { countedQuantity: 9, reviewVersion: 0, revision: 0, stockVersion: 0, scannedCodes: ["001"] };
  await counts.updateItem(count.id, count.items[0].id, input);
  const review = await counts.transition(count.id, "submit", 0);
  expect(products[0].stockQty).toBe(10);
  const lines = addProductLine([], products[0], [], 1, "001");
  await ordersApi.create(buildPosOrderInput({ lines, paymentMethod: "cash", payments: [], cashReceived: 3.5, changeDue: 0 }, "cashier", "shift"));
  const refreshed = await counts.get(count.id);
  expect(refreshed.items[0]).toMatchObject({ atCount: 10, countedQuantity: 9, variance: -1, currentQuantity: 9 });
  expect(postedBalance(refreshed.items[0])).toBe(8);
  for (let i = 0; i < 2; i++) {
    const approved = await counts.transition(count.id, "approve", review.reviewVersion);
    expect(approved.items[0].approvedQuantity).toBe(8);
  }
  expect(stockMovements).toMatchObject([
    { referenceType: "stock_count", reason: "correction", delta: -1, balanceAfter: 8 },
    { referenceType: "order", reason: "sale", delta: -1, balanceAfter: 9 },
  ]);
  expect(products.map(p => p.stockQty)).toEqual([8, 10]);
  expect(orders).toMatchObject([{ total: 3.5 }]);
});

it("blocks overlapping scopes and incomplete review, then cancels without applying an observed zero", async () => {
  const count = await counts.create({ type: "full", name: "Annual" });
  expect(() => counts.create({ type: "cycle", name: "Milk", productIds: ["b"] })).toThrow("Count in progress");
  await counts.updateItem(count.id, count.items[0].id, { countedQuantity: 0, reviewVersion: 0, revision: 0, stockVersion: 0 });
  expect(() => counts.transition(count.id, "submit", 0)).toThrow("Check quantities");
  const cancelled = await counts.transition(count.id, "cancel", 0);
  expect(cancelled.items.map(i => i.countedQuantity)).toEqual([0, null]);
  expect(products.map(p => p.stockQty)).toEqual([10, 10]);
  expect(stockMovements).toHaveLength(0);
});
