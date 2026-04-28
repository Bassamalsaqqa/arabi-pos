import type { Order, OrderItem, Payment } from "@/types";
import { orders, customers, customerDebts } from "./mockData";
import { getCurrentStoreId, isToday, ok, uid } from "./_utils";

export interface CreateOrderInput {
  cashierId: string;
  cashSessionId: string;
  items: Array<Omit<OrderItem, "id" | "lineTotal"> & { lineTotal?: number }>;
  discount: number;
  payments: Array<Omit<Payment, "id">>;
  customerId?: string;
  note?: string;
}

function nextReceiptNumber() {
  const maxReceipt = orders.reduce((max, order) => {
    const numericPart = Number(order.receiptNumber?.replace(/\D/g, "") || 0);
    return Math.max(max, numericPart);
  }, 0);
  return `R-${String(maxReceipt + 1).padStart(6, "0")}`;
}

export const ordersApi = {
  list: (params?: { today?: boolean; limit?: number }) => {
    let arr = orders.filter((o) => o.storeId === getCurrentStoreId());
    if (params?.today) arr = arr.filter((o) => isToday(o.createdAt));
    arr = [...arr].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    if (params?.limit) arr = arr.slice(0, params.limit);
    return ok(arr.map((o) => ({ ...o })));
  },
  create: (input: CreateOrderInput) => {
    if (!input.cashSessionId) {
      throw new Error("cashSessionId is required to create a completed POS order");
    }

    const items: OrderItem[] = input.items.map((it) => {
      const modSum = it.modifiers.reduce((s, m) => s + m.priceDelta, 0);
      const lineTotal = (it.unitPrice + modSum) * it.quantity;
      return {
        id: uid("oi"),
        productId: it.productId,
        name: it.name,
        unitPrice: it.unitPrice,
        quantity: it.quantity,
        modifiers: it.modifiers.map((modifier) => ({ ...modifier })),
        lineTotal,
      };
    });
    const subtotal = items.reduce((s, x) => s + x.lineTotal, 0);
    const total = Math.max(0, subtotal - input.discount);
    const payments: Payment[] = input.payments.map((p) => ({ ...p, id: uid("pay") }));
    const order: Order = {
      id: uid("o"),
      storeId: getCurrentStoreId(),
      receiptNumber: nextReceiptNumber(),
      cashSessionId: input.cashSessionId,
      cashierId: input.cashierId,
      items, subtotal, discount: input.discount, total, payments,
      status: "completed",
      customerId: input.customerId,
      createdAt: new Date().toISOString(),
      note: input.note,
    };
    orders.unshift(order);

    // If any payment is on debt, charge the customer.
    const debtPayments = payments.filter((p) => p.method === "debt");
    for (const dp of debtPayments) {
      const cid = dp.customerId ?? input.customerId;
      if (!cid) continue;
      const cust = customers.find((c) => c.id === cid);
      if (cust) cust.totalDebt += dp.amount;
      customerDebts.unshift({
        id: uid("d"), storeId: getCurrentStoreId(), customerId: cid,
        customerName: cust?.name ?? "—", type: "charge", amount: dp.amount,
        orderId: order.id, createdAt: order.createdAt, note: "طلب آجل",
      });
    }

    return ok(order);
  },
};
