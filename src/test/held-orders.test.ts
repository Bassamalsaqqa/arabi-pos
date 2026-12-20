import { beforeEach, describe, expect, it } from "vitest";
import { heldOrdersApi } from "@/services/api/heldOrders";
import { ordersApi } from "@/services/api/orders";
import { heldOrders, products, orders } from "@/services/api/mockData";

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
      idempotencyKey: "hold-active",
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

    const resumed = await heldOrdersApi.getById(created.id);
    expect(resumed.status).toBe("active");
    expect(await heldOrdersApi.list()).toHaveLength(1);
    const claimed = await heldOrdersApi.claim(created.id, "tab-A", null);
    expect(claimed.claim?.id).toBeTruthy();
    expect((await heldOrdersApi.claim(created.id, "tab-A", null)).claim?.id).toBe(claimed.claim?.id);
    expect(() => heldOrdersApi.claim(created.id, "tab-B", null)).toThrow();
    expect(() => heldOrdersApi.cancel(created.id)).toThrow();
    const sale = await ordersApi.create({
      heldOrderId: created.id, heldClaimKey: "tab-A", items: created.items, orderDiscount: created.orderDiscount,
      cashierId: "u_2", cashSessionId: "s", payments: [{ method: "cash", amount: created.total }],
    });
    expect(sale.heldOrderId).toBe(created.id);
    expect(await heldOrdersApi.list()).toHaveLength(0);
    expect(() => heldOrdersApi.getById(created.id)).toThrow("no longer available");
    orders.splice(orders.indexOf(sale), 1);
  });

  it("cancels without deleting historical held-order data", async () => {
    const product = products.find((candidate) =>
      candidate.storeId === "store_1" &&
      candidate.active &&
      candidate.modifierGroupIds.length === 0,
    )!;
    const created = await heldOrdersApi.create({
      idempotencyKey: "hold-cancel",
      items: [{ productId: product.id, quantity: 1, modifiers: [] }],
      paymentMethod: "card",
    });

    const claimed = await heldOrdersApi.claim(created.id, "cancel-then-release", null);
    const release = { claimId: claimed.claim!.id, claimKey: "cancel-then-release", expectedRegisterId: null, confirmedUnpaid: true as const };
    expect(() => heldOrdersApi.release(created.id, { ...release, claimKey: "someone-else" })).toThrow();
    await heldOrdersApi.release(created.id, release);
    expect(() => heldOrdersApi.claim(created.id, "cancel-then-release", null)).toThrow();
    const cancelled = await heldOrdersApi.cancel(created.id);
    expect(cancelled.status).toBe("cancelled");
    expect(heldOrders.find((candidate) => candidate.id === created.id)?.status).toBe("cancelled");
    expect(await heldOrdersApi.list()).toEqual([]);
  });
});
