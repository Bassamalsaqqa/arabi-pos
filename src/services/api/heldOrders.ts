import type { DiscountInput, HeldOrder, OrderItem, PaymentMethod } from "@/types";
import { heldOrders, modifierGroups, products } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export interface CreateHeldOrderInput {
  approvalToken?: string;
  items: Array<{
    productId: string;
    quantity: number;
    modifiers: Array<{ groupId: string; optionId: string }>;
    discount?: DiscountInput;
  }>;
  orderDiscount?: DiscountInput;
  paymentMethod: PaymentMethod;
  customerId?: string;
  note?: string;
}

function clone(order: HeldOrder): HeldOrder {
  return {
    ...order,
    items: order.items.map((item) => ({
      ...item,
      modifiers: item.modifiers.map((modifier) => ({ ...modifier })),
    })),
  };
}

export const heldOrdersApi = {
  list: () => ok(heldOrders.filter((order) =>
    order.storeId === getCurrentStoreId() && order.status === "active",
  ).map(clone)),

  create: (input: CreateHeldOrderInput) => {
    const items: OrderItem[] = input.items.map((line) => {
      const product = products.find((candidate) =>
        candidate.id === line.productId &&
        candidate.storeId === getCurrentStoreId() &&
        candidate.active,
      );
      if (!product) throw new Error("Product is unavailable");
      const modifiers = line.modifiers.map((selection) => {
        const group = modifierGroups.find((candidate) =>
          candidate.id === selection.groupId && product.modifierGroupIds.includes(candidate.id),
        );
        const option = group?.options.find((candidate) => candidate.id === selection.optionId);
        if (!group || !option) throw new Error("Modifier is unavailable");
        return {
          groupId: group.id,
          optionId: option.id,
          name: option.name,
          priceDelta: option.priceDelta,
        };
      });
      const lineTotal = (product.price + modifiers.reduce((sum, modifier) => sum + modifier.priceDelta, 0)) * line.quantity;
      const lineDiscount = discountAmount(lineTotal, line.discount);
      return {
        id: uid("hoi"),
        productId: product.id,
        name: product.name,
        unitPrice: product.price,
        quantity: line.quantity,
        modifiers,
        lineTotal,
        lineDiscount,
        discount: line.discount,
      };
    });
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const lineDiscounts = items.reduce((sum, item) => sum + (item.lineDiscount || 0), 0);
    const discount = lineDiscounts + discountAmount(subtotal - lineDiscounts, input.orderDiscount);
    const order: HeldOrder = {
      id: uid("ho"),
      storeId: getCurrentStoreId(),
      ticketLabel: `H-${String(heldOrders.length + 1).padStart(6, "0")}`,
      heldByUserId: "mock-user",
      customerId: input.customerId,
      paymentMethod: input.paymentMethod,
      items,
      subtotal,
      discount,
      orderDiscount: input.orderDiscount,
      total: subtotal - discount,
      status: "active",
      note: input.note,
      heldAt: new Date().toISOString(),
    };
    heldOrders.unshift(order);
    return ok(clone(order));
  },

  consume: (id: string) => {
    const order = heldOrders.find((candidate) =>
      candidate.id === id && candidate.storeId === getCurrentStoreId(),
    );
    if (!order || order.status !== "active") throw new Error("This held order is no longer available");
    order.status = "consumed";
    order.consumedAt = new Date().toISOString();
    return ok(clone(order));
  },

  cancel: (id: string) => {
    const order = heldOrders.find((candidate) =>
      candidate.id === id && candidate.storeId === getCurrentStoreId(),
    );
    if (!order || order.status !== "active") throw new Error("This held order is no longer available");
    order.status = "cancelled";
    order.cancelledAt = new Date().toISOString();
    return ok(clone(order));
  },
};

function discountAmount(base: number, discount?: DiscountInput) {
  if (!discount) return 0;
  const amount = discount.type === "percentage" ? base * discount.value / 100 : discount.value;
  return Math.min(Math.max(0, amount), base);
}
