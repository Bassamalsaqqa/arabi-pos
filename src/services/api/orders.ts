import { cents, discountAmount, extendedPrice } from "@/features/pos/utils/cart";
import { prorate } from "@/features/pos/utils/refundPreview";
import { selectedOptions } from "./modifiers";
import { recordStock, scanStillMatches } from "./stock.mock";
import { fitsUnit } from "@/utils/numbers";
import { verifyHeldClaim } from "./heldOrders";
import { mockQuote } from "./refunds.mock";
import type { DiscountInput, Order, OrderItem, Payment, ReceiptFilters, RecordReceiptReprintInput, ReturnDisposition, ReturnMode, ReturnReasonCode } from "@/types";
import { matchingReceipts, mockCsv, receiptPage } from "./receipts.mock";
import { orders, products, categories, heldOrders, customers, customerDebts, customerStoreCreditMovements } from "./mockData";
import { getCurrentStore, getCurrentUser, getCurrentStoreId, ok, uid } from "./_utils";

export interface CreateOrderInput {
  expectedRegisterId?: string | null;
  heldOrderId?: string;
  heldClaimKey?: string;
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
  expectedRegisterId?: string | null;
  idempotencyKey?: string;
  approvalToken?: string;
  originalOrderId: string;
  cashierId: string;
  cashSessionId: string;
  lines: RefundLineInput[];
  /** Method used to issue the refund. */
  refundMethod: "original" | Payment["method"];
  quoteId?: string;
  terminalConfirmed?: boolean;
  terminalReference?: string;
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
  expectedRegisterId?: string | null;
  idempotencyKey?: string;
  terminalConfirmed?: boolean;
  terminalReference?: string;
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

const completed = new Map<string, { payload: string; id: string }>();
const receiptKey = (key: string) => getCurrentStoreId() + "/" + key;

export const ordersApi = {
  checkoutResult: (key: string, cashSessionId: string) => {
    const result = completed.get(receiptKey(key));
    return ok(orders.find(o => o.storeId === getCurrentStoreId() && o.id === result?.id && o.cashSessionId === cashSessionId) ?? null);
  },
  list: (filters?: ReceiptFilters) => ok(matchingReceipts(filters).slice(0, filters?.limit).map(o => ({ ...o }))),
  page: (filters: ReceiptFilters, cursor?: string) => ok(receiptPage(filters, cursor)),
  csv: (filters: ReceiptFilters) => ok(mockCsv("receipts.csv", [
    ["receiptNumber", "postedAt", "status", "total", "matchedAmount"],
    ...receiptPage({ ...filters, limit: orders.length }).rows.map(o => [o.receiptNumber, o.postedAt, o.status, o.total.toFixed(2), o.matchedAmount.toFixed(2)]),
  ])),
  getById: (id: string, forVoid = false) => {
    const order = orders.find((o) => o.id === id && o.storeId === getCurrentStoreId());
    if (forVoid && order && (order.status !== "completed" || order.refundOfOrderId || orders.some(x => x.storeId === order.storeId && x.exchangeOrderId === id))) return ok(null);
    return ok(order ? { ...order } : null);
  },
  /** Returns refunded quantity per original order item id for the given order. */
  refundedByItem: (originalOrderId: string) => {
    const map: Record<string, number> = {};
    for (const o of orders) {
      if (o.storeId !== getCurrentStoreId() || o.refundOfOrderId !== originalOrderId) continue;
      for (const it of o.items) {
        const k = it.refundOfOrderItemId;
        if (!k) continue;
        map[k] = Math.round(((map[k] || 0) + Math.abs(it.quantity)) * 1000) / 1000;
      }
    }
    return ok(map);
  },
  create: (input: CreateOrderInput) => {
    if (!input.cashSessionId) {
      throw new Error("cashSessionId is required to create a completed POS order");
    }

    const key = input.idempotencyKey && receiptKey(input.idempotencyKey);
    const payload = JSON.stringify({ ...input, approvalToken: undefined });
    const previous = key && completed.get(key);
    if (previous) {
      const sale = orders.find(o => o.id === previous.id && o.storeId === getCurrentStoreId());
      if (!sale || payload !== previous.payload) throw new Error("This checkout key is in use");
      return ok(sale);
    }
    const held = heldOrders.find(h => h.storeId === getCurrentStoreId() && h.id === input.heldOrderId && h.status === "active");
    if (input.heldOrderId && !held) throw new Error("This held order is no longer available");
    if (held) verifyHeldClaim(held, input.heldClaimKey, input.expectedRegisterId ?? null);
    const items: OrderItem[] = input.items.map(it => {
      const product = products.find(p => p.storeId === getCurrentStoreId() && p.id === it.productId);
      if (!product?.active || product.soldOut || !scanStillMatches(product, it.scannedCodes, it.chosenCodes) || (it.unit && it.unit !== product.unit) || cents(product.price) !== cents(it.unitPrice) ||
          !fitsUnit(it.quantity, product.unit) || it.quantity <= 0) throw new Error("Review the item, quantity and price");
      const modifiers = selectedOptions(product, it.modifiers);
      const price = modifiers.reduce((sum, mod) => sum + cents(mod.priceDelta), cents(it.unitPrice));
      if (price < 0) throw new Error("Review price");
      const lineTotal = extendedPrice(price / 100, it.quantity);
      return {
        ...it, id: uid("oi"), unit: product.unit, stockTracked: product.trackStock, unitCostSnapshot: product?.cost ?? null, categoryIdSnapshot: product?.categoryId,
        categoryNameSnapshot: categories.find(c => c.storeId === getCurrentStoreId() && c.id === product?.categoryId)?.name,
        modifiers, lineTotal,
        lineDiscount: discountAmount(lineTotal, it.discount),
      };
    });
    const gross = items.reduce((sum, x) => sum + cents(x.lineTotal), 0);
    const lineDiscounts = items.reduce((sum, x) => sum + cents(x.lineDiscount ?? 0), 0);
    const base = gross - lineDiscounts;
    const orderDiscount = cents(discountAmount(base / 100, input.orderDiscount));
    const subtotal = gross / 100;
    const discount = (lineDiscounts + orderDiscount) / 100;
    const total = (base - orderDiscount) / 100;
    if (!(total > 0) || input.payments.reduce((sum, p) => sum + cents(p.amount), 0) !== cents(total)
      || input.payments.some(p => p.amount <= 0 || (p.customerId && p.customerId !== input.customerId)
        || (p.method === "card" && !p.terminalConfirmed))) throw new Error("Check payments");
    let eligible = 0;
    let allocated = 0;
    for (const item of items) {
      const line = cents(item.lineDiscount ?? 0);
      eligible += cents(item.lineTotal) - line;
      const target = prorate(orderDiscount, eligible, base);
      item.orderDiscountShare = (target - allocated) / 100;
      item.discountShare = (line + target - allocated) / 100;
      allocated = target;
    }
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
    const store = getCurrentStore();
    const order: Order = {
      seller: store ? {
        name: store.name, nameAr: store.nameAr, phone: store.phone, address: store.address,
        taxNumber: store.taxNumber, logoUrl: store.logoUrl, currency: store.currency,
        timezone: store.settings?.localization.timezone, footer: store.settings?.receipt.footerNote,
      } : undefined,
      cashierName: getCurrentUser()?.name,
      id: uid("o"),
      storeId: getCurrentStoreId(),
      receiptNumber: nextReceiptNumber(),
      heldOrderId: held?.id,
      cashSessionId: input.cashSessionId,
      cashierId: input.cashierId,
      items, subtotal, discount, orderDiscount: input.orderDiscount, total, payments,
      status: "completed",
      customerId: input.customerId,
      createdAt: new Date().toISOString(),
      note: input.note,
      refundedAmount: 0,
    };
    recordStock(items.filter(item => item.stockTracked).map(item => ({
      product: products.find(p => p.storeId === order.storeId && p.id === item.productId)!,
      delta: -item.quantity, reason: "sale",
    })), "order", order.id);
    if (key) completed.set(key, { payload, id: order.id });
    if (held) {
      held.claim = null;
      held.status = "consumed";
      held.consumedAt = order.createdAt;
    }
    orders.unshift(order);

    // Charge debt for any debt payments.
    const debtPayments = payments.filter((p) => p.method === "debt");
    for (const dp of debtPayments) {
      const cid = dp.customerId ?? input.customerId;
      if (!cid) continue;
      const cust = customers.find((c) => c.id === cid);
      if (!cust) continue;
      cust.totalDebt = (cents(cust.totalDebt) + cents(dp.amount)) / 100;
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
      customer.storeCreditBalance = (cents(customer.storeCreditBalance) - cents(amount)) / 100;
      customerStoreCreditMovements.unshift({
        id: uid("sc"), storeId: getCurrentStoreId(), customerId, orderId: order.id,
        type: "redeem", amount, balanceAfter: customer.storeCreditBalance,
        createdAt: order.createdAt, note: `Sale ${order.receiptNumber}`,
      });
    }

    return ok(order);
  },
  quoteRefund: (input: CreateRefundInput) => ok(mockQuote(input)),
  refund: (input: CreateRefundInput) => {
    const quote = mockQuote(input);
    if (input.quoteId && quote.quoteId !== input.quoteId) throw new Error("Return changed");
    if (quote.payments.some(p => p.method === "card") && !input.terminalConfirmed) throw new Error("Check card terminal");
    const original = orders.find(o => o.id === input.originalOrderId && o.storeId === getCurrentStoreId())!;
    const refundItems = quote.lines.map(line => {
      const item = original.items.find(i => i.id === line.orderItemId)!;
      return {
        id: uid("oi"), productId: item.productId, name: item.name, nameAr: item.nameAr, unit: item.unit,
        unitCostSnapshot: item.unitCostSnapshot, categoryIdSnapshot: item.categoryIdSnapshot, categoryNameSnapshot: item.categoryNameSnapshot,
        unitPrice: item.unitPrice, modifiers: item.modifiers.map(m => ({ ...m })),
        quantity: -line.quantity, lineTotal: -line.amountCents / 100,
        refundOfOrderItemId: item.id, returnDisposition: line.disposition,
      };
    });
    const total = -quote.amountCents / 100;
    const refund: Order = {
      id: uid("o"),
      storeId: getCurrentStoreId(),
      receiptNumber: nextReceiptNumber("RF"),
      cashSessionId: input.cashSessionId,
      cashierId: input.cashierId,
      items: refundItems, seller: original.seller, cashierName: getCurrentUser()?.name,
      originalReceiptNumber: original.receiptNumber,
      replacementReceiptNumber: orders.find(o => o.id === quote.exchangeOrderId)?.receiptNumber,
      refundSources: quote.sources,
      subtotal: total,
      discount: 0,
      total,
      payments: quote.payments.map(p => ({
        id: uid("pay"), method: p.method, amount: -p.amountCents / 100,
        ...(p.method === "card" ? { terminalReference: input.terminalReference } : {}),
        ...(["debt", "store_credit"].includes(p.method) ? { customerId: quote.customerId } : {}),
      })),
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
    recordStock(quote.lines.flatMap(line => {
      const source = original.items.find(item => item.id === line.orderItemId)!;
      return line.disposition === "restock" && source.stockTracked ? [{
        product: products.find(p => p.storeId === original.storeId && p.id === source.productId)!,
        delta: line.quantity, reason: "return" as const,
      }] : [];
    }), "refund", refund.id);
    orders.unshift(refund);

    original.refundedAmount = (cents(original.refundedAmount ?? 0) + quote.amountCents) / 100;
    original.status = quote.fullyReturned ? "refunded" : "partially_refunded";
    const customer = customers.find(c => c.id === quote.customerId && c.storeId === original.storeId);
    for (const { method, amountCents } of quote.payments) {
      if (!customer) continue;
      const movement = {
        id: uid("movement"), storeId: original.storeId, customerId: customer.id,
        orderId: refund.id, createdAt: refund.createdAt, amount: amountCents / 100, note: refund.receiptNumber,
      };
      if (method === "debt") {
        customer.totalDebt = (cents(customer.totalDebt) - amountCents) / 100;
        customerDebts.unshift({ ...movement, customerName: customer.name, type: "payment", balanceAfter: customer.totalDebt });
      } else if (method === "store_credit") {
        customer.storeCreditBalance = (cents(customer.storeCreditBalance) + amountCents) / 100;
        customerStoreCreditMovements.unshift({ ...movement, type: "issue", balanceAfter: customer.storeCreditBalance });
      }
    }
    return ok(refund);
  },
  voidCompleted: (input: VoidOrderInput) => {
    const o = orders.find((x) => x.id === input.orderId && x.storeId === getCurrentStoreId());
    if (!o) throw new Error("order not found");
    if (orders.some(x => x.storeId === o.storeId && x.exchangeOrderId === o.id)) throw new Error("Cannot void an exchange replacement");
    if (o.refundOfOrderId) throw new Error("cannot void a refund order");
    if (o.status === "voided") return ok({ ...o });
    if (o.status === "refunded" || o.status === "partially_refunded") {
      throw new Error("cannot void a refunded order");
    }
    if (o.payments.some(p => p.method === "card") && !input.terminalConfirmed) throw new Error("Confirm terminal reversal");
    recordStock(o.items.filter(item => item.stockTracked).map(item => ({
      product: products.find(p => p.storeId === o.storeId && p.id === item.productId)!,
      delta: item.quantity, reason: "return",
    })), "void", o.id);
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
