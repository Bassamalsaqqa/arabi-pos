import { signInCatalogManager } from "./demoCatalog";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { purchaseOrdersApi as purchases } from "@/services/api/purchaseOrders";
import { supplierBillsApi as bills } from "@/services/api/supplierBills";
import { ordersApi } from "@/services/api/orders";
import { ApiError } from "@/services/http";
import { SESSION_KEYS } from "@/services/session";
import { productsApi } from "@/services/api/products";
import { reportsApi } from "@/services/api/reports";
import { expenses, orders, products, purchaseOrders, stockMovements, supplierBills, supplierCredits, suppliers, STORE_ID } from "@/services/api/mockData";

beforeEach(signInCatalogManager);

afterEach(() => {
  vi.useRealTimers();
  localStorage.removeItem(SESSION_KEYS.user);
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-12-15T10:00:00Z"));
  const base = { ...products[0], storeId: STORE_ID, active: true, trackStock: true, stockQty: 0, unit: "piece" as const,
    cost: 3, costBasis: undefined, price: 8, modifierGroupIds: [] };
  products.splice(0, products.length, { ...base, id: "a" }, { ...base, id: "b" });
  expenses.length = orders.length = supplierCredits.length = stockMovements.length = purchaseOrders.length = supplierBills.length = 0;
  suppliers.splice(0, suppliers.length, { id: "supplier", storeId: STORE_ID, name: "Supplier" });
});
it("reconciles a complete direct delivery without treating the draft as a sent order", async () => {
  const draft = await purchases.create({ supplierId: "supplier", items: [{ productId: "a", quantity: 12, unitCost: 3 }] });
  const row = { itemId: draft.items[0].id, acceptedQuantity: 10, damagedQuantity: 1, rejectedQuantity: 1, backorderedQuantity: 0, unitCost: 3 };
  const input = { expectedRevision: draft.revision, createBill: true, supplierInvoiceNumber: "D1", billTotal: 30, items: [row] };
  expect(() => purchases.receive(draft.id, input)).toThrow();
  const delivery = { ...input, directDelivery: true as const };
  expect(() => purchases.receive(draft.id, { ...delivery, items: [{ ...row, damagedQuantity: 0 }] })).toThrow();
  expect(products[0].stockQty).toBe(0);
  expect(supplierBills).toHaveLength(0);
  const received = await purchases.receive(draft.id, delivery);
  expect(received.status).toBe("received");
  expect(received.sentAt).toBeUndefined();
  expect(() => purchases.receive(draft.id, delivery)).toThrow();
  expect(products[0].stockQty).toBe(10);
  expect(supplierBills).toMatchObject([{ remainingAmount: 30 }]);
});

async function sent() {
  const draft = await purchases.create({ supplierId: "supplier", items: ["a", "b"].map(productId => ({ productId, quantity: 10, unitCost: 3 })) });
  return purchases.send(draft.id, draft.revision);
}
const row = (itemId: string, acceptedQuantity: number, unitCost = 4) =>
  ({ itemId, acceptedQuantity, unitCost, rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 });

it("leaves stock and cost alone if a later receipt line is invalid", async () => {
  const order = await sent();
  await expect(async () => purchases.receive(order.id, {
    expectedRevision: order.revision, items: [row(order.items[0].id, 10), row(order.items[1].id, 10.1)],
  })).rejects.toThrow();
  expect(products[0]).toMatchObject({ cost: 3, stockQty: 0 });
  expect(stockMovements).toHaveLength(0);
  expect(purchaseOrders[0].receipts).toEqual([]);
});

it("requires review before a supplier return can convert part of the credit to excess", async () => {
  const order = await sent();
  const itemId = order.items[0].id;
  const saved = await purchases.receive(order.id, { items: [row(itemId, 10)], expectedRevision: order.revision,
    createBill: true, billTotal: 40, supplierInvoiceNumber: "split" });
  const receipt = saved.receipts[0];
  const draft = { expectedRevision: saved.revision, reason: "Damaged", expectedAmount: 8,
    items: [{ itemId, receiptItemId: receipt.items[0].id, quantity: 2 }] };
  await bills.pay(receipt.bill!.id, { amount: 35, method: "transfer" });
  await expect(async () => purchases.createReturn(order.id, { ...draft, expectedRemainingAmount: 40 })).rejects.toThrow("bill/balance");
  await expect(async () => purchases.createReturn(order.id, draft)).rejects.toThrow("bill/balance");
  expect(products[0].stockQty).toBe(10);
  expect(stockMovements).toHaveLength(1);
  expect(supplierCredits).toHaveLength(0);
  expect((await purchases.get(order.id)).revision).toBe(saved.revision);
  const result = await purchases.createReturn(order.id, { ...draft, expectedRemainingAmount: 5 });
  expect(result.receipts[0].bill).toMatchObject({ creditedAmount: 5, remainingAmount: 0, paidAmount: 35 });
  expect(products[0].stockQty).toBe(8);
  expect(stockMovements).toHaveLength(2);
  expect(supplierCredits).toMatchObject([{ amount: 8, available: 3 }]);
});

it("applies discounted returns to the original supplier without inventing cash", async () => {
  const order = await sent();
  const itemId = order.items[0].id;
  const saved = await purchases.receive(order.id, { items: [row(itemId, 3, 1)],
    expectedRevision: order.revision, createBill: true, discountAmount: 2, billTotal: 1, supplierInvoiceNumber: "123" });
  const line = saved.receipts[0].items[0];
  expect(supplierBills[0].totalAmount).toBe(1);
  await bills.pay(supplierBills[0].id, { amount: 0.5, method: "card" });
  for (const [index, expectedAmount] of [0.33, 0.34, 0.33].entries()) {
    const result = await purchases.createReturn(order.id, { expectedRevision: saved.revision + index, reason: "quality", expectedAmount,
      expectedRemainingAmount: [0.5, 0.17, 0][index],
      items: [{ itemId, receiptItemId: line.id, quantity: 1 }] });
    expect(result.returns[index].items[0].amount).toBe(expectedAmount);
  }
  expect(products[0].stockQty).toBe(0);
  expect(await bills.totals()).toMatchObject({ paid: 0.5, credited: 0.5, availableCredit: 0.5, outstanding: 0 });
  const other = await bills.create({ supplierId: "supplier", supplierName: "Supplier", totalAmount: 5 });
  const credit = (await bills.credits()).find(c => c.available === 0.33)!;
  const data = { creditId: credit.id, amount: 0.33 };
  await bills.applyCredit(other.id, data);
  await expect(async () => bills.applyCredit(other.id, data)).rejects.toThrow();
  expect(await bills.totals()).toMatchObject({ paid: 0.5, credited: 0.83, availableCredit: 0.17, outstanding: 4.67 });
});

const till = { cashierId: "cashier", cashSessionId: "drawer" };
const sell = (quantity: number) => ordersApi.create({ ...till, items: [
  { productId: "a", name: "Coffee", quantity, unitPrice: 8, modifiers: [] },
], payments: [{ method: "cash", amount: 8 * quantity }] });

it("uses the discounted net across tickets and restocks at the original cost after repricing", async () => {
  const order = await sent();
  const itemId = order.items[0].id;
  const received = await purchases.receive(order.id, { expectedRevision: order.revision,
    items: [row(itemId, 3, 1)], discountAmount: 2 });
  await productsApi.update("a", { name: "Coffee", cost: 0.33 });
  await sell(1);
  const sale = await sell(2);
  const daily = await reportsApi.daily();
  expect(daily.estimatedProfit).toBe(23);
  expect(products[0]).toMatchObject({ stockQty: 0, cost: 0.33, costBasis: { amount: 1, quantity: 3 } });
  expect((await productsApi.list({ till: true }))[0].costBasis).toBeUndefined();
  await purchases.receive(order.id, { expectedRevision: received.revision, items: [row(itemId, 1, 7)] });
  expect(products[0].costBasis).toBeUndefined();
  const report = await reportsApi.range(daily.date, daily.date);
  expect(report).toMatchObject({ summary: { grossMargin: 23 }, products: [{ margin: 23 }], categories: [{ margin: 23 }] });
  expect((await reportsApi.rangeCsv(daily.date, daily.date)).content).toContain('"estimatedProfit","23.00"');
  const refund = await ordersApi.refund({ ...till, originalOrderId: sale.id, refundMethod: "cash", mode: "refund", reasonCode: "changed_mind",
    lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }] });
  expect(refund.items[0]).not.toHaveProperty("costBasis");
  expect(refund.items[0]).not.toHaveProperty("unitCostSnapshot");
  expect((await reportsApi.daily()).estimatedProfit).toBe(15.33);
  expect(products[0]).toMatchObject({ stockQty: 2, cost: 7 });
});

it("keeps exact costs in reports and off cashier receipts, including retries and voids", async () => {
  const order = await sent();
  await purchases.receive(order.id, { expectedRevision: order.revision, items: [row(order.items[0].id, 6, 0.01)], discountAmount: 0.05 });
  localStorage.setItem(SESSION_KEYS.user, "u_ak_csh");
  const input = { ...till, cashierId: "u_ak_csh", idempotencyKey: "private-cost",
    items: [{ productId: "a", name: "Coffee", quantity: 3, unitPrice: 8, modifiers: [] }],
    payments: [{ method: "cash" as const, amount: 24 }] };
  const { data: sale } = await ordersApi.checkout(input);
  const replay = await ordersApi.create(input);
  const recovered = await ordersApi.recoverCheckout(input.idempotencyKey, input.cashSessionId);
  const detail = await ordersApi.getById(sale.id, true);
  const history = await ordersApi.list();
  expect((await reportsApi.daily()).estimatedProfit).toBe(23.99);
  const voidInput = { orderId: sale.id, reason: "Correction" };
  const voided = await ordersApi.voidCompleted(voidInput);
  const retried = await ordersApi.voidCompleted(voidInput);
  for (const receipt of [sale, replay, recovered.data, detail, ...history, voided, retried]) {
    expect(receipt?.items[0]).toMatchObject({ unitPrice: 8, quantity: 3, lineTotal: 24 });
    expect(receipt?.items[0]).not.toHaveProperty("costBasis");
    expect(receipt?.items[0]).not.toHaveProperty("unitCostSnapshot");
  }
  expect((await reportsApi.daily()).estimatedProfit).toBe(0);
});

it("keeps an undiscounted quote and divides discounted net by accepted weight", async () => {
  products[0].unit = "kg";
  const order = await sent();
  for (const [revision, discountAmount, cost] of [[2, 0, 1.01], [3, 0.01, 0.96]]) {
    await purchases.receive(order.id, { expectedRevision: revision, items: [row(order.items[0].id, 0.125, 1.01)], discountAmount });
    expect(products[0].cost).toBe(cost);
    expect(products[0].costBasis).toBeUndefined();
  }
});

it("rounds mixed half-cent costs once and reverses the same margin on a later void day", async () => {
  let order = await sent();
  const sales = [];
  for (const [count, price, discountAmount] of [[3, 0.01, 0.02], [6, 0.01, 0.05], [1, 0.50, 0]]) {
    order = await purchases.receive(order.id, { expectedRevision: order.revision, items: [row(order.items[0].id, count, price)], discountAmount });
    sales.push(await sell(1));
  }
  vi.setSystemTime(new Date("2025-12-16T10:00:00Z"));
  for (const sale of sales) await ordersApi.voidCompleted({ orderId: sale.id, reason: "Mistake" });
  const report = await reportsApi.range("2025-12-16", "2025-12-16");
  expect(report.summary.grossMargin).toBe(-23.49);
  expect(report.comparison.summary.grossMargin).toBe(23.49);
});

it("preserves legacy cents and clears the rounded basis on an explicit replacement", async () => {
  await productsApi.update("a", { cost: 0.33, expectedCost: 300 });
  await productsApi.adjustStock("a", { delta: 3, reason: "restock" });
  await sell(3);
  const order = await sent();
  await purchases.receive(order.id, { expectedRevision: order.revision, items: [row(order.items[0].id, 6, 0.01)], discountAmount: 0.05 });
  expect((await reportsApi.daily()).estimatedProfit).toBe(23.01);
  expect(products[0]).toMatchObject({ cost: 0, costBasis: { amount: 0.01, quantity: 6 } });
  const replace = { productIds: ["a"], operation: "set_cost" as const, value: 0 };
  const expectedValues = { a: { amountCents: 1, quantityUnits: 6000 } };
  expect(() => productsApi.bulkUpdate({ ...replace, expectedValues: { a: 0 } })).toThrow("Review");
  await productsApi.bulkUpdate({ ...replace, expectedValues });
  expect(products[0].costBasis).toBeUndefined();
});

it.each([
  { quantity: 3, quote: 1, discount: 2, amountCents: 100, percent: 100, expected: 0.67 },
  { quantity: 6, quote: 0.01, discount: 0.05, amountCents: 1, percent: -100, expected: 0 },
])("applies $percent% to the exact net before replacing it with a cent cost", async ({ quantity, quote, discount, amountCents, percent, expected }) => {
  const order = await sent();
  await purchases.receive(order.id, { expectedRevision: order.revision, items: [row(order.items[0].id, quantity, quote)], discountAmount: discount });
  const edit = { productIds: ["a"], operation: "adjust_cost_percent" as const, value: percent };
  const quantityUnits = quantity * 1000;
  const expectedValues = { a: { amountCents, quantityUnits } };
  expect(() => productsApi.bulkUpdate(edit)).toThrow("Review");
  expect(() => productsApi.bulkUpdate({ ...edit, expectedValues: { a: { amountCents, quantityUnits: quantityUnits + 1 } } })).toThrow("Review");
  await productsApi.bulkUpdate({ ...edit, expectedValues, value: 0 });
  expect(products[0].costBasis).toBeDefined();
  await productsApi.bulkUpdate({ ...edit, expectedValues });
  expect(products[0].cost).toBe(expected);
  expect(products[0].costBasis).toBeUndefined();
});

it("flags stale ordinary and fractional bulk previews without applying earlier rows", async () => {
  const edit = { productIds: ["b", "a"], operation: "set_cost" as const, value: 9, expectedValues: { a: 0, b: 300 } };
  const order = await sent();
  for (const discounted of [false, true]) {
    if (discounted) await purchases.receive(order.id, { expectedRevision: order.revision,
      items: [row(order.items[0].id, 6, 0.01)], discountAmount: 0.05 });
    const result = Promise.resolve().then(() => productsApi.bulkUpdate(edit));
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ status: 422, code: "validation_failed", fields: { expectedValues: [expect.any(String)] } });
    expect(products[1].cost).toBe(3);
  }
});

it("rejects an unchanged estimate after a discounted batch until the supplier explicitly quotes it", async () => {
  const order = await sent();
  const product = products[1];
  product.costBasis = { amount: 8.99, quantity: 3 };
  const input = { expectedRevision: order.revision, createBill: true, supplierInvoiceNumber: "New",
    items: order.items.map(item => row(item.id, 1, 3)) };
  await expect(async () => purchases.receive(order.id, input)).rejects.toMatchObject({ fields: { supplierCost: expect.any(Array) } });
  expect(stockMovements).toHaveLength(0);
  expect(supplierBills).toHaveLength(0);
  expect(product.costBasis).toEqual({ amount: 8.99, quantity: 3 });
  const saved = await purchases.receive(order.id, {
    ...input, items: [input.items[0], { ...input.items[1], supplierCostEntered: true }],
  });
  expect(saved.receipts[0].netAmount).toBe(6);
  expect(saved.receipts[0].items[1]).not.toHaveProperty("supplierCostEntered");
  expect(product.costBasis).toBeUndefined();
});

it("keeps a superseded estimate out of later partial deliveries even after the catalog basis clears", async () => {
  products[0].cost = 0;
  const draft = await purchases.create({ supplierId: "supplier", items: [{ productId: "a", quantity: 2000, unitCost: 0 }] });
  const order = await purchases.send(draft.id, draft.revision);
  const id = order.items[0].id;
  products[0].costBasis = { amount: 4, quantity: 1000 };
  const first = await purchases.receive(order.id, { expectedRevision: order.revision, items: [row(id, 1000, 0.01)] });
  expect(products[0]).toMatchObject({ cost: 0.01, stockQty: 1000, costBasis: undefined });
  const input = { expectedRevision: first.revision, items: [row(id, 1000, 0)] };
  await expect(async () => purchases.receive(order.id, input)).rejects.toMatchObject({ fields: { supplierCost: expect.any(Array) } });
  expect(stockMovements).toHaveLength(1);
  const last = await purchases.receive(order.id, { ...input, items: [{ ...input.items[0], supplierCostEntered: true }] });
  expect(last.receipts.map(receipt => receipt.netAmount)).toEqual([10, 0]);
  expect(products[0]).toMatchObject({ cost: 0, stockQty: 2000 });
  expect(supplierBills).toHaveLength(0);
});

it("checks each draft line again at save and send and binds review to the saved items", async () => {
  products[0].cost = 0;
  const input = { supplierId: "supplier", items: [{ productId: "a", quantity: 1000, unitCost: 0 }] };
  const draft = await purchases.create(input);
  products[0].costBasis = { amount: 4, quantity: 1000 };
  const error = { fields: { supplierCost: expect.any(Array) } };
  await expect(async () => purchases.create(input)).rejects.toMatchObject(error);
  await expect(async () => purchases.update(draft.id, { ...input, expectedRevision: 1 })).rejects.toMatchObject(error);
  await expect(async () => purchases.send(draft.id, draft.revision)).rejects.toMatchObject(error);
  expect(purchaseOrders).toHaveLength(1);
  expect(purchaseOrders[0]).toMatchObject({ status: "draft", revision: 1 });
  const saved = await purchases.update(draft.id, { ...input, expectedRevision: 1, items: [{ ...input.items[0], supplierCostEntered: true }] });
  await expect(async () => purchases.send(draft.id, saved.revision, [draft.items[0].id])).rejects.toMatchObject(error);
  expect(await purchases.send(draft.id, saved.revision, [saved.items[0].id])).toMatchObject({ status: "sent", revision: 3 });
  expect(await purchases.send(draft.id, saved.revision)).toMatchObject({ status: "sent", revision: 3 });
  expect(products[0].costBasis).toEqual({ amount: 4, quantity: 1000 });
});

it("never infers a free delivery from another order, a stale draft, or a zero placeholder", async () => {
  products[0].cost = 0;
  const input = { supplierId: "supplier", items: [{ productId: "a", quantity: 1000, unitCost: 0 }] };
  const a = await purchases.create(input);
  const b = await purchases.create(input);
  const saved = await purchases.create(input);
  await purchases.send(a.id, 1);
  await purchases.send(b.id, 1);
  products[0].costBasis = { amount: 4, quantity: 1000 };
  await purchases.receive(a.id, { expectedRevision: 2, items: [row(a.items[0].id, 1000, 0.01)] });
  expect(products[0]).toMatchObject({ cost: 0.01, stockQty: 1000, costBasis: undefined });
  const error = { fields: { supplierCost: expect.any(Array) } };
  const stale = row(b.items[0].id, 1000, 0);
  await expect(async () => purchases.receive(b.id, { expectedRevision: 2, items: [stale] })).rejects.toMatchObject(error);
  await expect(async () => purchases.send(saved.id, 1)).rejects.toMatchObject(error);
  await expect(async () => purchases.update(saved.id, { ...input, expectedRevision: 1 })).rejects.toMatchObject(error);
  expect(stockMovements).toHaveLength(1);
  const free = await purchases.receive(b.id, { expectedRevision: 2, items: [{ ...stale, supplierCostEntered: true }] });
  expect(free.receipts[0].netAmount).toBe(0);
  expect(products[0]).toMatchObject({ cost: 0, stockQty: 2000 });
  const other = await sent();
  const zero = row(other.items[0].id, 1, 0);
  await expect(async () => purchases.receive(other.id, { expectedRevision: 2, items: [zero] })).rejects.toMatchObject(error);
  expect(stockMovements).toHaveLength(2);
});
