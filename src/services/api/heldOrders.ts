import type { DiscountInput, HeldOrder, OrderItem, PaymentMethod } from "@/types";
import { heldOrders, modifierGroups, products } from "./mockData";
import { cents, discountAmount, extendedPrice } from "@/features/pos/utils/cart";
import { getCurrentStoreId, getCurrentUserId, ok, uid } from "./_utils";

export interface CreateHeldOrderInput {
  expectedRegisterId?: string | null;
  approvalToken?: string;
  idempotencyKey: string;
  items: Array<{
    productId: string;
    expectedUnitPrice?: number;
    quantity: number;
    modifiers: Array<{ groupId: string; optionId: string; expectedDelta?: number }>;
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

const heldKeys = new Map<string, { id: string; payload: string }>();

export const heldOrdersApi = {
  count: () => ok(heldOrders.filter(order => order.storeId === getCurrentStoreId() && order.status === "active").length),
  list: () => ok(heldOrders.filter((order) =>
    order.storeId === getCurrentStoreId() && order.status === "active",
  ).map(clone)),

  create: (input: CreateHeldOrderInput) => {
    const key = getCurrentStoreId() + "/" + input.idempotencyKey;
    const payload = JSON.stringify({ ...input, approvalToken: undefined });
    const prior = heldKeys.get(key);
    if (prior) {
      const held = heldOrders.find(h => h.storeId === getCurrentStoreId() && h.id === prior.id);
      if (!held || prior.payload !== payload) throw new Error("This key is in use");
      return ok(clone(held));
    }
    const items: OrderItem[] = input.items.map((line) => {
      const product = products.find((candidate) =>
        candidate.id === line.productId &&
        candidate.storeId === getCurrentStoreId() &&
        candidate.active,
      );
      if (!product || product.soldOut || (line.expectedUnitPrice != null && product.price !== line.expectedUnitPrice)) throw new Error("Product is unavailable");
      const modifiers = line.modifiers.map((selection) => {
        const group = modifierGroups.find((candidate) =>
          candidate.id === selection.groupId && product.modifierGroupIds.includes(candidate.id),
        );
        const option = group?.options.find((candidate) => candidate.id === selection.optionId);
        if (!group || !option) throw new Error("Modifier is unavailable");
        return {
          groupId: group.id,
          optionId: option.id,
          name: option.name, nameAr: option.nameAr,
          priceDelta: option.priceDelta,
        };
      });
      const lineTotal = extendedPrice(modifiers.reduce((sum, m) => sum + cents(m.priceDelta), cents(product.price)) / 100, line.quantity);
      const lineDiscount = discountAmount(lineTotal, line.discount);
      return {
        id: uid("hoi"),
        productId: product.id,
        name: product.name, nameAr: product.nameAr, unit: product.unit,
        unitPrice: product.price,
        quantity: line.quantity,
        modifiers,
        lineTotal,
        lineDiscount,
        discount: line.discount,
      };
    });
    const subtotal = items.reduce((sum, item) => sum + cents(item.lineTotal), 0) / 100;
    const lines = items.reduce((sum, item) => sum + cents(item.lineDiscount ?? 0), 0);
    const discount = (lines + cents(discountAmount((cents(subtotal) - lines) / 100, input.orderDiscount))) / 100;
    const order: HeldOrder = {
      id: uid("ho"),
      storeId: getCurrentStoreId(),
      ticketLabel: `H-${String(heldOrders.length + 1).padStart(6, "0")}`,
      heldByUserId: getCurrentUserId() ?? "",
      customerId: input.customerId,
      paymentMethod: input.paymentMethod,
      items,
      subtotal,
      discount,
      orderDiscount: input.orderDiscount,
      total: (cents(subtotal) - cents(discount)) / 100,
      status: "active",
      note: input.note,
      heldAt: new Date().toISOString(),
    };
    heldKeys.set(key, { id: order.id, payload });
    heldOrders.unshift(order);
    return ok(clone(order));
  },

  getById: (id: string) => {
    const order = heldOrders.find((candidate) =>
      candidate.id === id && candidate.storeId === getCurrentStoreId(),
    );
    if (!order || order.status !== "active") throw new Error("This held order is no longer available");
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
