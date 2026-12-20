import { beforeEach, expect, it } from "vitest";
import { addProductLine } from "@/features/pos/utils/cart";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { changed, scanUnit, setCount } from "@/features/stock-counts/counts";
import { heldOrdersApi } from "@/services/api/heldOrders";
import { ordersApi } from "@/services/api/orders";
import { products, stockCounts, stockMovements, STORE_ID } from "@/services/api/mockData";
import { stockCountsApi } from "@/services/api/stockCounts";

beforeEach(() => {
  const base = { ...products[0], storeId: STORE_ID, price: 1, active: true, trackStock: true, soldOut: false,
    stockQty: 10, unit: "piece" as const, modifierGroupIds: [] };
  products.splice(0, products.length, { ...base, id: "a", sku: "M", barcode: "007" }, { ...base, id: "b", sku: "007", barcode: "008" });
  stockCounts.length = stockMovements.length = 0;
});

it("keeps each explicit and unique scan on a combined line, a hold and checkout", async () => {
  const product = products[0];
  const lines = addProductLine(addProductLine([], product, [], 1, "007", true), product, [], 1, "M");
  const sale = buildPosOrderInput({ lines, paymentMethod: "cash", payments: [], cashReceived: 2, changeDue: 0 }, "u_2", "s");
  expect(sale.items[0]).toMatchObject({ chosenCodes: ["007"], scannedCodes: ["m"], quantity: 2 });
  const hold = await heldOrdersApi.create({ idempotencyKey: "mixed", paymentMethod: "cash", items: sale.items });
  expect(hold.items[0]).toMatchObject({ chosenCodes: ["007"], scannedCodes: ["m"] });
  product.barcode = "009";
  expect(() => ordersApi.create(sale)).toThrow();
  expect(() => heldOrdersApi.create({ idempotencyKey: "mixed2", paymentMethod: "cash", items: sale.items })).toThrow();
  expect(product.stockQty).toEqual(10);
});

it("retains count scan evidence through a manual edit and checks outside the worksheet", async () => {
  const count = await stockCountsApi.create({ type: "cycle", productIds: ["a"], name: "A" });
  const [row] = count.items;
  const draft = setCount(scanUnit(scanUnit({}, row, "007"), row, "007"), row, "4")[row.id];
  expect(draft.scannedCodes).toEqual(["007"]);
  expect(changed({ ...row, barcode: "009" }, draft)).toBe(true);
  const entry = { ...draft, countedQuantity: 4 };
  expect(() => stockCountsApi.updateItem(count.id, row.id, entry)).toThrow("Scan changed");
  products[1].storeId = "other";
  expect((await stockCountsApi.updateItem(count.id, row.id, entry)).countedQuantity).toBe(4);
});

it("only a physical count can restore a fractional legacy piece balance to a whole unit", async () => {
  products[0].stockQty = 1.5;
  const count = await stockCountsApi.create({ type: "cycle", productIds: ["a"], name: "A" });
  await stockCountsApi.updateItem(count.id, count.items[0].id, { countedQuantity: 1, revision: 0, stockVersion: 0 });
  const review = await stockCountsApi.transition(count.id, "submit", 0);
  await stockCountsApi.transition(count.id, "approve", review.reviewVersion);
  expect(stockMovements).toMatchObject([{ delta: -0.5, balanceAfter: 1, referenceType: "stock_count" }]);
});
