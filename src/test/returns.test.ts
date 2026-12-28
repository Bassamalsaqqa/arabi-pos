import { describe, expect, it } from "vitest";
import { ordersApi, type CreateRefundInput } from "@/services/api/orders";
import { orders, products } from "@/services/api/mockData";
import { formatQuantity } from "@/utils/numbers";

describe("Demo receipt parity", () => {
  it("keeps the saved allocation, cumulative thirds, original tender, stale quote and final cent", async () => {
    products.push({ id: "milk", name: "Milk", nameAr: "حليب", price: 1, unit: "liter", categoryId: "food",
      storeId: "store_1", modifierGroupIds: [], active: true, trackStock: true, stockQty: 3 });
    const order = await ordersApi.create({
      cashierId: "u_2", cashSessionId: "cs_open_1",
      items: [{ productId: "milk", name: "Milk", nameAr: "حليب", unitPrice: 1, quantity: 3, modifiers: [] }],
      orderDiscount: { type: "fixed", value: 2, reasonCode: "promotion" },
      payments: [{ method: "cash", amount: .4, tenderedAmount: .4, changeAmount: 0 },
        { method: "card", amount: .6, terminalConfirmed: true }],
    });
    try {
      const line = order.items[0];
      expect(line.discountShare).toEqual(2);
      const input: CreateRefundInput = {
        cashierId: "u_2", cashSessionId: "cs_open_1", originalOrderId: order.id,
        lines: [{ orderItemId: line.id, quantity: 1, disposition: "restock" }],
        mode: "refund", refundMethod: "original", reasonCode: "changed_mind", terminalConfirmed: true,
      };
      for (const amount of [33, 34, 33]) {
        const quote = await ordersApi.quoteRefund(input);
        expect(quote.amountCents).toBe(amount);
        expect(quote.payments.reduce((sum, p) => sum + p.amountCents, 0)).toBe(amount);
        const refund = await ordersApi.refund({ ...input, quoteId: quote.quoteId });
        expect(refund.total).toBe(-amount / 100);
        expect(refund.items[0].nameAr).toBe("حليب");
        expect(() => ordersApi.refund({ ...input, quoteId: quote.quoteId })).toThrow();
      }
      expect(await ordersApi.getById(order.id)).toMatchObject({ refundedAmount: 1, status: "refunded" });
      expect(order).toMatchObject({ refundedAmount: 0, status: "completed" });
      expect(products.find(p => p.id === "milk")?.stockQty).toBe(3);
    } finally {
      products.splice(products.findIndex(p => p.id === "milk"), 1);
      for (let i = orders.length - 1; i >= 0; i--) {
        if (orders[i].id === order.id || orders[i].refundOfOrderId === order.id) orders.splice(i, 1);
      }
    }
  });

  it("prints exact metric quantities", () => {
    expect(formatQuantity(.125, "kg", "en")).toBe("125 g");
    expect(formatQuantity(.125, "kg", "ar")).toBe("125 غ");
    expect(formatQuantity(1.005, "liter", "en")).toBe("1005 ml");
  });
});
