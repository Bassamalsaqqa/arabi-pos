import type { DiscountInput, Order, OrderItem, Payment, RecordReceiptReprintInput, ReturnDisposition, ReturnMode, ReturnReasonCode } from "@/types";
import { orders, customers, customerDebts, customerStoreCreditMovements } from "./mockData";
import { getCurrentStoreId, isToday, ok, uid } from "./_utils";

export interface CreateOrderInput {
  idempotencyKey?: string;
  approvalToken?: string;
  cashierId: string;
  cashSessionId: string;
  items: Array<Omit<OrderItem, "id" | "lineTotal"> & { lineTotal?: number }>;
  orderDiscount?: DiscountInput;
  payments: Array<Omit<Payment, "id">>;
  customerId?: string;
  note?: string;
}

export interface RefundLineInput {
  /** OrderItem id from the original order. */
  orderItemId: string;
  /** Quantity being refunded (must be <= original quantity not yet refunded). */
  quantity: number;
  disposition: ReturnDisposition;
}

export interface CreateRefundInput {
  idempotencyKey?: string;
  approvalToken?: string;
  originalOrderId: string;
  cashierId: string;
  cashSessionId: string;
  lines: RefundLineInput[];
  /** Method used to issue the refund. */
  refundMethod: Payment["method"];
  customerId?: string;
  note?: string;
  reasonCode: ReturnReasonCode;
  mode: ReturnMode;
  /** Required when mode is exchange; identifies the completed replacement sale. */
  exchangeOrderId?: string;
  /** Optional detail supplementing the structured reason. */
  reason?: string;
}

export interface VoidOrderInput {
  orderId: string;
  reason: string;
  userId?: string;
  approvalToken?: string;
}

function nextReceiptNumber(prefix = "R") {
  const maxReceipt = orders.reduce((max, order) => {
    const numericPart = Number(order.receiptNumber?.replace(/\D/g, "") || 0);
    return Math.max(max, numericPart);
  }, 0);
  return `${prefix}-${String(maxReceipt + 1).padStart(6, "0")}`;
}

function discountAmount(base: number, discount?: DiscountInput) {
  if (!discount) return 0;
  const amount = discount.type === "percentage" ? base * discount.value / 100 : discount.value;
  return Math.min(Math.max(0, amount), base);
}

export const ordersApi = {
  list: (params?: { today?: boolean; limit?: number; search?: string }) => {
    let arr = orders.filter((o) => o.storeId === getCurrentStoreId());
    if (params?.today) arr = arr.filter((o) => isToday(o.createdAt));
    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      if (q) {
        arr = arr.filter((o) =>
          o.receiptNumber.toLowerCase().includes(q) ||
          o.items.some((it) => it.name.toLowerCase().includes(q)),
        );
      }
    }
    arr = [...arr].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    if (params?.limit) arr = arr.slice(0, params.limit);
    return ok(arr.map((o) => ({ ...o })));
  },
  getById: (id: string) => {
    const order = orders.find((o) => o.id === id && o.storeId === getCurrentStoreId());
    return ok(order ? { ...order } : null);
  },
  /** Returns refunded quantity per original order item id for the given order. */
  refundedByItem: (originalOrderId: string) => {
    const map: Record<string, number> = {};
    for (const o of orders) {
      if (o.refundOfOrderId !== originalOrderId) continue;
      for (const it of o.items) {
        const k = it.refundOfOrderItemId;
        if (!k) continue;
        map[k] = (map[k] || 0) + Math.abs(it.quantity);
      }
    }
    return ok(map);
  },
  create: (input: CreateOrderInput) => {
    if (!input.cashSessionId) {
      throw new Error("cashSessionId is required to create a completed POS order");
    }

    const items: OrderItem[] = input.items.map((it) => {
      const modSum = it.modifiers.reduce((s, m) => s + m.priceDelta, 0);
      const lineTotal = (it.unitPrice + modSum) * it.quantity;
      const lineDiscount = discountAmount(lineTotal, it.discount);
      return {
        id: uid("oi"),
        productId: it.productId,
        name: it.name,
        unitPrice: it.unitPrice,
        quantity: it.quantity,
        modifiers: it.modifiers.map((modifier) => ({ ...modifier })),
        lineTotal,
        lineDiscount,
        discount: it.discount,
      };
    });
    const subtotal = items.reduce((s, x) => s + x.lineTotal, 0);
    const lineDiscounts = items.reduce((sum, item) => sum + (item.lineDiscount || 0), 0);
    const orderDiscountAmount = discountAmount(subtotal - lineDiscounts, input.orderDiscount);
    const discount = lineDiscounts + orderDiscountAmount;
    const total = Math.max(0, subtotal - discount);
    const payments: Payment[] = input.payments.map((p) => ({ ...p, id: uid("pay") }));
    const debtByCustomer = new Map<string, number>();
    for (const payment of payments.filter((row) => row.method === "debt")) {
      const customerId = payment.customerId ?? input.customerId;
      if (!customerId) throw new Error("Debt payment requires a customer.");
      debtByCustomer.set(customerId, (debtByCustomer.get(customerId) ?? 0) + payment.amount);
    }
    for (const [customerId, amount] of debtByCustomer) {
      const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
      if (!customer?.active) throw new Error("Customer is inactive or invalid for this store.");
      if (customer.creditLimit !== undefined && customer.totalDebt + amount > customer.creditLimit) {
        throw new Error("This sale exceeds the customer credit limit.");
      }
    }
    const creditByCustomer = new Map<string, number>();
    for (const payment of payments.filter((row) => row.method === "store_credit")) {
      const customerId = payment.customerId ?? input.customerId;
      if (!customerId) throw new Error("Store credit payment requires a customer.");
      creditByCustomer.set(customerId, (creditByCustomer.get(customerId) ?? 0) + payment.amount);
    }
    for (const [customerId, amount] of creditByCustomer) {
      const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
      if (!customer?.active) throw new Error("Customer is inactive or invalid for this store.");
      if (customer.storeCreditBalance < amount) throw new Error("Store credit payment exceeds the customer balance.");
    }
    const order: Order = {
      id: uid("o"),
      storeId: getCurrentStoreId(),
      receiptNumber: nextReceiptNumber(),
      cashSessionId: input.cashSessionId,
      cashierId: input.cashierId,
      items, subtotal, discount, orderDiscount: input.orderDiscount, total, payments,
      status: "completed",
      customerId: input.customerId,
      createdAt: new Date().toISOString(),
      note: input.note,
      refundedAmount: 0,
    };
    orders.unshift(order);

    // Charge debt for any debt payments.
    const debtPayments = payments.filter((p) => p.method === "debt");
    for (const dp of debtPayments) {
      const cid = dp.customerId ?? input.customerId;
      if (!cid) continue;
      const cust = customers.find((c) => c.id === cid);
      if (!cust) continue;
      cust.totalDebt += dp.amount;
      customerDebts.unshift({
        id: uid("d"), storeId: getCurrentStoreId(), customerId: cid,
        customerName: cust?.name ?? "—", type: "charge", amount: dp.amount,
        balanceAfter: cust.totalDebt,
        dueAt: new Date(Date.now() + cust.paymentTermsDays * 86400000).toISOString(),
        orderId: order.id, createdAt: order.createdAt, note: `Sale ${order.receiptNumber}`,
      });
    }

    for (const [customerId, amount] of creditByCustomer) {
      const customer = customers.find((row) => row.id === customerId)!;
      customer.storeCreditBalance -= amount;
      customerStoreCreditMovements.unshift({
        id: uid("sc"), storeId: getCurrentStoreId(), customerId, orderId: order.id,
        type: "redeem", amount, balanceAfter: customer.storeCreditBalance,
        createdAt: order.createdAt, note: `Sale ${order.receiptNumber}`,
      });
    }

    return ok(order);
  },
  refund: (input: CreateRefundInput) => {
    const original = orders.find((o) => o.id === input.originalOrderId && o.storeId === getCurrentStoreId());
    if (!original) throw new Error("original order not found");
    if (original.refundOfOrderId) throw new Error("cannot refund a refund");
    if (original.status === "voided") throw new Error("cannot refund a voided order");
    if (input.mode === "exchange") {
      const replacement = orders.find((o) =>
        o.id === input.exchangeOrderId
        && o.storeId === getCurrentStoreId()
        && o.status === "completed"
        && !o.refundOfOrderId
        && o.id !== original.id
      );
      if (!replacement) throw new Error("a completed replacement sale is required");
      if (orders.some((o) => o.exchangeOrderId === replacement.id)) {
        throw new Error("replacement sale is already linked to an exchange");
      }
    }
    // Already refunded quantities keyed by ORIGINAL ORDER ITEM ID.
    const alreadyRefunded: Record<string, number> = {};
    for (const o of orders) {
      if (o.refundOfOrderId !== original.id) continue;
      for (const it of o.items) {
        const key = it.refundOfOrderItemId;
        if (!key) continue;
        alreadyRefunded[key] = (alreadyRefunded[key] || 0) + Math.abs(it.quantity);
      }
    }

    const refundItems: OrderItem[] = [];
    for (const line of input.lines) {
      const orig = original.items.find((it) => it.id === line.orderItemId);
      if (!orig) continue;
      const remaining = orig.quantity - (alreadyRefunded[orig.id] || 0);
      const qty = Math.min(line.quantity, remaining);
      if (qty <= 0) continue;
      refundItems.push({
        id: uid("oi"),
        productId: orig.productId,
        name: orig.name,
        unitPrice: orig.unitPrice,
        quantity: -qty,
        modifiers: orig.modifiers.map((m) => ({ ...m })),
        lineTotal: -((orig.unitPrice + orig.modifiers.reduce((s, m) => s + m.priceDelta, 0)) * qty),
        refundOfOrderItemId: orig.id,
        returnDisposition: line.disposition,
      });
    }

    if (refundItems.length === 0) throw new Error("nothing to refund");

    const subtotal = refundItems.reduce((s, x) => s + x.lineTotal, 0); // negative
    const total = subtotal; // no discount on refunds
    const storeCreditCustomer = input.refundMethod === "store_credit"
      ? customers.find((row) => row.id === (input.customerId ?? original.customerId) && row.storeId === getCurrentStoreId())
      : undefined;
    if (input.refundMethod === "store_credit" && !storeCreditCustomer?.active) {
      throw new Error("Store credit refund requires an active customer.");
    }

    const refundPayment: Payment = {
      id: uid("pay"),
      method: input.refundMethod,
      amount: total, // negative
      ...(input.refundMethod === "debt" || input.refundMethod === "store_credit" ? { customerId: input.customerId ?? original.customerId } : {}),
    };

    const refund: Order = {
      id: uid("o"),
      storeId: getCurrentStoreId(),
      receiptNumber: nextReceiptNumber("RF"),
      cashSessionId: input.cashSessionId,
      cashierId: input.cashierId,
      items: refundItems,
      subtotal,
      discount: 0,
      total,
      payments: [refundPayment],
      status: "completed",
      customerId: input.customerId ?? original.customerId,
      createdAt: new Date().toISOString(),
      note: input.note,
      refundOfOrderId: original.id,
      refundReason: input.reason,
      returnReasonCode: input.reasonCode,
      returnMode: input.mode,
      exchangeOrderId: input.exchangeOrderId,
    };
    orders.unshift(refund);

    // Update original status & refundedAmount, computed PER ORIGINAL LINE ID.
    original.refundedAmount = (original.refundedAmount || 0) + Math.abs(total);
    const refundedThisCall: Record<string, number> = {};
    for (const r of refundItems) {
      const k = r.refundOfOrderItemId!;
      refundedThisCall[k] = (refundedThisCall[k] || 0) + Math.abs(r.quantity);
    }
    const totalQty = original.items.reduce((s, it) => s + it.quantity, 0);
    const refundedQty = original.items.reduce((s, it) => {
      const done = (alreadyRefunded[it.id] || 0) + (refundedThisCall[it.id] || 0);
      return s + Math.min(it.quantity, done);
    }, 0);
    original.status = refundedQty >= totalQty ? "refunded" : "partially_refunded";

    // If refund issued via debt, reduce customer debt (negative charge).
    if (input.refundMethod === "debt") {
      const cid = input.customerId ?? original.customerId;
      if (cid) {
        const cust = customers.find((c) => c.id === cid);
        if (cust) cust.totalDebt += total; // total is negative
        customerDebts.unshift({
          id: uid("d"), storeId: getCurrentStoreId(), customerId: cid,
          customerName: cust?.name ?? "—", type: "payment", amount: Math.abs(total),
          orderId: refund.id, createdAt: refund.createdAt, note: "مرتجع",
        });
      }
    }
    if (input.refundMethod === "store_credit") {
      const customer = storeCreditCustomer!;
      customer.storeCreditBalance += Math.abs(total);
      customerStoreCreditMovements.unshift({
        id: uid("sc"), storeId: getCurrentStoreId(), customerId: customer.id, orderId: refund.id,
        type: "issue", amount: Math.abs(total), balanceAfter: customer.storeCreditBalance,
        createdAt: refund.createdAt, note: `Refund ${refund.receiptNumber}`,
      });
    }

    return ok(refund);
  },
  voidCompleted: (input: VoidOrderInput) => {
    const o = orders.find((x) => x.id === input.orderId && x.storeId === getCurrentStoreId());
    if (!o) throw new Error("order not found");
    if (o.refundOfOrderId) throw new Error("cannot void a refund order");
    if (o.status === "voided") return ok({ ...o });
    if (o.status === "refunded" || o.status === "partially_refunded") {
      throw new Error("cannot void a refunded order");
    }
    o.status = "voided";
    o.voidReason = input.reason;
    o.voidedAt = new Date().toISOString();
    const creditAmount = o.payments.filter((payment) => payment.method === "store_credit").reduce((sum, payment) => sum + payment.amount, 0);
    if (creditAmount > 0 && o.customerId) {
      const customer = customers.find((row) => row.id === o.customerId && row.storeId === getCurrentStoreId());
      if (customer) {
        customer.storeCreditBalance += creditAmount;
        customerStoreCreditMovements.unshift({
          id: uid("sc"), storeId: getCurrentStoreId(), customerId: customer.id, orderId: o.id,
          type: "restore", amount: creditAmount, balanceAfter: customer.storeCreditBalance,
          createdAt: o.voidedAt, note: `Void ${o.receiptNumber}`,
        });
      }
    }
    return ok({ ...o });
  },
  recordReprint: (orderId: string, input: RecordReceiptReprintInput) => {
    const order = orders.find((row) => row.id === orderId && row.storeId === getCurrentStoreId());
    if (!order) throw new Error("order not found");
    if (input.reasonCode === "other" && !input.reasonNote?.trim()) throw new Error("A reprint note is required.");
    if (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > 3) throw new Error("Copies must be between 1 and 3.");
    return ok({ recorded: true as const });
  },
};
