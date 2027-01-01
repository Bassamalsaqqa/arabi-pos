import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addProductLine } from "@/features/pos/utils/cart";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { changed, countPage, indexCount, scanUnit, setCount } from "@/features/stock-counts/counts";
import * as mockApi from "@/services/api/_utils";
import { heldOrdersApi } from "@/services/api/heldOrders";
import { ordersApi } from "@/services/api/orders";
import { products, stockCounts, stockMovements, STORE_ID } from "@/services/api/mockData";
import { stockCountsApi } from "@/services/api/stockCounts";

afterEach(() => { vi.restoreAllMocks(); });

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
  const entry = { ...draft, reviewVersion: count.reviewVersion, countedQuantity: 4 };
  expect(() => stockCountsApi.updateItem(count.id, row.id, entry)).toThrow("Scan changed");
  products[1].storeId = "other";
  expect((await stockCountsApi.updateItem(count.id, row.id, entry)).countedQuantity).toBe(4);
});

it("only a physical count can restore a fractional legacy piece balance to a whole unit", async () => {
  products[0].stockQty = 1.5;
  const count = await stockCountsApi.create({ type: "cycle", productIds: ["a"], name: "A" });
  await stockCountsApi.updateItem(count.id, count.items[0].id, { countedQuantity: 1, reviewVersion: 0, revision: 0, stockVersion: 0 });
  const review = await stockCountsApi.transition(count.id, "submit", 0);
  await stockCountsApi.transition(count.id, "approve", review.reviewVersion);
  expect(stockMovements).toMatchObject([{ delta: -0.5, balanceAfter: 1, referenceType: "stock_count" }]);
});

it("stops a mock batch at the first stale row without adjusting inventory or repeating an observation", async () => {
  products.push({ ...products[0], id: "c", sku: "C", barcode: "009" });
  const count = await stockCountsApi.create({ type: "full", name: "Shelf" });
  const lines = count.items.map(({ id }) => ({ itemId: id, input: { reviewVersion: 0, revision: 0, stockVersion: 0, countedQuantity: 3 } }));
  await stockCountsApi.updateItem(count.id, lines[1].itemId, { ...lines[1].input, countedQuantity: 8 });
  const result = await stockCountsApi.updateItems(count.id, lines);
  expect(result.items.map(i => i.id)).toEqual([lines[0].itemId]);
  expect(result.stopped).toMatchObject({ itemId: lines[1].itemId, status: 422, fields: { recount: expect.any(Array) } });
  expect((await stockCountsApi.get(count.id)).items.map(i => i.countedQuantity)).toEqual([3, 8, null]);
  expect(stockMovements).toHaveLength(0);
  expect(products.map(p => p.stockQty)).toEqual([10, 10, 10]);
});

it("rolls back the entire mock batch and its retry markers on a foreign item", async () => {
  const count = await stockCountsApi.create({ type: "cycle", productIds: ["a"], name: "A" });
  const other = await stockCountsApi.create({ type: "cycle", productIds: ["b"], name: "B" });
  const input = { reviewVersion: 0, revision: 0, stockVersion: 0, countedQuantity: 4 };
  const first = { itemId: count.items[0].id, input };
  await expect(stockCountsApi.updateItems(count.id, [first, { itemId: other.items[0].id, input }]))
    .rejects.toMatchObject({ status: 404 });
  expect(await stockCountsApi.get(count.id)).toEqual(count);
  expect(await stockCountsApi.get(other.id)).toEqual(other);
  const retry = await stockCountsApi.updateItems(count.id, [first]);
  expect(retry).toMatchObject({ items: [{ revision: 1, countedQuantity: 4 }], stopped: null });
  expect(stockMovements).toHaveLength(0);
});

it("preserves pending retries across a 404 and replays the latest snapshot only once", async () => {
  const count = await stockCountsApi.create({ type: "full", name: "Shelf" });
  const input = { reviewVersion: 0, revision: 0, stockVersion: 0, countedQuantity: 4 };
  const lines = count.items.map(({ id }) => ({ itemId: id, input }));
  vi.spyOn(mockApi, "ok").mockRejectedValueOnce(new Error("Lost reply"));
  await expect(stockCountsApi.updateItems(count.id, lines)).rejects.toThrow("Lost reply");
  const committed = await stockCountsApi.get(count.id);
  expect(committed.items.map(i => i.revision)).toEqual([1, 1]);

  const later = { ...input, revision: 1, countedQuantity: 7 };
  const aborted = [lines[0], { itemId: lines[1].itemId, input: later }, { itemId: "missing", input }];
  await expect(stockCountsApi.updateItems(count.id, aborted)).rejects.toMatchObject({ status: 404 });
  expect(await stockCountsApi.get(count.id)).toEqual(committed);
  await stockCountsApi.updateItem(count.id, lines[0].itemId, later);
  const retry = await stockCountsApi.updateItems(count.id, lines);
  expect(retry).toMatchObject({ items: [{ revision: 2, countedQuantity: 7 }, { revision: 1, countedQuantity: 4 }], stopped: null });
  expect(() => stockCountsApi.updateItem(count.id, lines[0].itemId, input)).toThrow("Recount");
  expect(await stockCountsApi.updateItem(count.id, lines[1].itemId, later)).toMatchObject({ revision: 2, countedQuantity: 7 });
  expect(stockMovements).toHaveLength(0);
});

it("acknowledges an exact replay before a closed count stops the batch with 409", async () => {
  const count = await stockCountsApi.create({ type: "full", name: "Shelf" });
  const input = { reviewVersion: 0, revision: 0, stockVersion: 0, countedQuantity: 4 };
  const [first, second] = count.items.map(({ id }) => ({ itemId: id, input }));
  vi.spyOn(mockApi, "ok").mockRejectedValueOnce(new Error("Lost reply"));
  await expect(stockCountsApi.updateItem(count.id, first.itemId, input)).rejects.toThrow("Lost reply");
  await stockCountsApi.updateItem(count.id, second.itemId, input);
  await stockCountsApi.transition(count.id, "submit", 0);
  const retry = await stockCountsApi.updateItems(count.id, [first, second]);
  expect(retry).toMatchObject({ items: [{ id: first.itemId, revision: 1 }], stopped: { itemId: second.itemId, status: 409 } });
  expect(() => stockCountsApi.updateItem(count.id, first.itemId, input)).toThrow("Recount");
});

it("distinguishes one owner, duplicate fields, ambiguous scans and refreshed assignments", async () => {
  const { items } = await stockCountsApi.create({ type: "full", name: "Scan" });
  const a = { ...items[0], barcode: "٠٠٧", sku: " 007 " };
  const b = { ...items[1], sku: "Tea", barcode: "008", available: false };
  const { codes } = indexCount([a, b]);
  expect(codes.get("007")).toBe(a);
  expect(codes.get("tea")).toBe(b);
  expect(codes.get("7")).toBeUndefined();
  const conflict = { ...b, sku: "007" };
  expect(indexCount([a, conflict]).codes.get("007")).toBeNull();
  expect(indexCount([{ ...a, barcode: "", sku: "" }, conflict]).codes.get("007")).toBe(conflict);
});

it("pins a scan past the page boundary without dropping, reordering or duplicating other rows", async () => {
  const { items } = await stockCountsApi.create({ type: "full", name: "Page" });
  const all = Array.from({ length: 81 }, (_, i) => ({ ...items[0], id: String(i) }));
  const { rows } = indexCount(all);
  for (const id of ["0", "19", "39", "40", "80", "filtered-out"]) {
    const ordered = [...all.filter(item => item.id === id), ...all.filter(item => item.id !== id)];
    for (const limit of [40, 80, 120]) {
      expect(countPage(rows, id, limit).map(entry => entry.item)).toEqual(ordered.slice(0, limit));
    }
  }
});

it("replays the committed prefix after reopen but rejects unsent observations from the earlier round", async () => {
  const count = await stockCountsApi.create({ type: "full", name: "Shelf" });
  const input = { reviewVersion: 0, revision: 0, stockVersion: 0, countedQuantity: 4 };
  const [first, second] = count.items.map(({ id }) => ({ itemId: id, input }));
  vi.spyOn(mockApi, "ok").mockRejectedValueOnce(new Error("Lost reply"));
  await expect(stockCountsApi.updateItems(count.id, [first, second])).rejects.toThrow("Lost reply");
  const edit = { ...input, revision: 1, countedQuantity: 6 };
  await stockCountsApi.transition(count.id, "submit", 0);
  await stockCountsApi.transition(count.id, "reopen", 1);
  expect(() => stockCountsApi.updateItem(count.id, second.itemId, edit)).toThrow("Recount");
  expect(() => stockCountsApi.updateItem(count.id, second.itemId, { ...edit, reviewVersion: undefined })).toThrow("Recount");
  const result = await stockCountsApi.updateItems(count.id, [first, { ...second, input: edit }]);
  expect(result.items).toMatchObject([{ revision: 1, countedQuantity: 4 }]);
  expect(result.stopped).toMatchObject({ itemId: second.itemId, status: 422, fields: { reviewVersion: expect.any(Array) } });
  expect(await stockCountsApi.updateItem(count.id, second.itemId, { ...edit, reviewVersion: 1 }))
    .toMatchObject({ revision: 2, countedQuantity: 6 });
  expect(stockMovements).toHaveLength(0);
});
