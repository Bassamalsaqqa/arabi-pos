import { beforeEach, describe, expect, it } from "vitest";
import { heldOrdersApi } from "@/services/api/heldOrders";
import { heldOrders, products } from "@/services/api/mockData";

describe("held orders mock contract", () => {
  beforeEach(() => {
    heldOrders.splice(0, heldOrders.length);
  });

  it("persists, lists, and consumes a structured held cart snapshot", async () => {
    const product = products.find((candidate) =>
      candidate.storeId === "store_1" &&
      candidate.active &&
      candidate.modifierGroupIds.length === 0,
    );
    expect(product).toBeDefined();

    const created = await heldOrdersApi.create({
      items: [{ productId: product!.id, quantity: 2, modifiers: [] }],
      orderDiscount: { type: "fixed", value: 1, reasonCode: "promotion" },
      paymentMethod: "cash",
    });

    expect(created.status).toBe("active");
    expect(created.items[0]).toMatchObject({
      productId: product!.id,
      name: product!.name,
      unitPrice: product!.price,
      quantity: 2,
    });
    expect(created.total).toBe(created.subtotal - 1);
    expect(await heldOrdersApi.list()).toHaveLength(1);

    const consumed = await heldOrdersApi.consume(created.id);
    expect(consumed.status).toBe("consumed");
    expect(await heldOrdersApi.list()).toHaveLength(0);
    expect(() => heldOrdersApi.consume(created.id)).toThrow("no longer available");
  });

  it("cancels without deleting historical held-order data", async () => {
    const product = products.find((candidate) =>
      candidate.storeId === "store_1" &&
      candidate.active &&
      candidate.modifierGroupIds.length === 0,
    )!;
    const created = await heldOrdersApi.create({
      items: [{ productId: product.id, quantity: 1, modifiers: [] }],
      paymentMethod: "card",
    });

    const cancelled = await heldOrdersApi.cancel(created.id);
    expect(cancelled.status).toBe("cancelled");
    expect(heldOrders.find((candidate) => candidate.id === created.id)?.status).toBe("cancelled");
    expect(await heldOrdersApi.list()).toEqual([]);
  });
});
