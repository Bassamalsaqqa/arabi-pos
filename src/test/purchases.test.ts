import { beforeEach, expect, it } from "vitest";
import { purchaseOrdersApi as purchases } from "@/services/api/purchaseOrders";
import { supplierBillsApi as bills } from "@/services/api/supplierBills";
import { products, purchaseOrders, stockMovements, supplierBills, supplierCredits, suppliers, STORE_ID } from "@/services/api/mockData";

beforeEach(() => {
  const base = { ...products[0], storeId: STORE_ID, active: true, trackStock: true, stockQty: 0, unit: "piece" as const, cost: 3 };
  products.splice(0, products.length, { ...base, id: "a" }, { ...base, id: "b" });
  supplierCredits.length = stockMovements.length = purchaseOrders.length = supplierBills.length = 0;
  suppliers.splice(0, suppliers.length, { id: "supplier", storeId: STORE_ID, name: "Supplier" });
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
