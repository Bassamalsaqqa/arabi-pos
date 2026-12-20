import { fitsUnit } from "@/utils/numbers";
import type { Order, PaymentMethod, RefundQuote } from "@/types";
import { cents } from "@/features/pos/utils/cart";
import { prorate, refundPreviewCents } from "@/features/pos/utils/refundPreview";
import type { CreateRefundInput } from "./orders";
import { customers, orders } from "./mockData";
import { getCurrentStoreId } from "./_utils";

const units = (quantity: number) => Math.round(quantity * 1000);

function net(item: Order["items"][number]) {
  return cents(item.lineTotal) - (item.discountShare == null
    ? cents(item.lineDiscount ?? 0) + cents(item.orderDiscountShare ?? 0)
    : cents(item.discountShare));
}

export function mockQuote(input: CreateRefundInput): RefundQuote {
  const storeId = getCurrentStoreId();
  const sale = orders.find(o => o.storeId === storeId && o.id === input.originalOrderId);
  if (!sale || sale.refundOfOrderId || !["completed", "partially_refunded"].includes(sale.status)) {
    throw new Error("nothing to refund");
  }
  const customerId = sale.customerId || input.customerId;
  if (sale.customerId && input.customerId && input.customerId !== sale.customerId) throw new Error("Wrong customer");
  const customer = customers.find(c => c.storeId === storeId && c.id === customerId);
  const replacement = input.mode === "exchange"
    ? orders.find(o => o.id === input.exchangeOrderId && o.storeId === storeId)
    : undefined;
  if (input.mode === "exchange" && (!replacement || replacement.status !== "completed" || replacement.refundOfOrderId
    || replacement.id === sale.id || (replacement.customerId && customerId && replacement.customerId !== customerId)
    || orders.some(o => o.storeId === storeId && o.exchangeOrderId === replacement.id))) throw new Error("Invalid replacement");
  const history = orders.filter(o => o.storeId === storeId && o.refundOfOrderId === sale.id);
  const funds = new Map<PaymentMethod, number>();
  const returned = new Map<string, number>();
  const credited = new Map<string, number>();
  for (const p of sale.payments) funds.set(p.method, (funds.get(p.method) ?? 0) + cents(p.amount));
  for (const old of history) {
    for (const item of old.items) {
      const id = item.refundOfOrderItemId;
      if (!id) throw new Error("Unknown returned line");
      returned.set(id, (returned.get(id) ?? 0) - units(item.quantity));
      credited.set(id, (credited.get(id) ?? 0) - cents(item.lineTotal));
    }
    for (const [method, amount] of Object.entries(old.refundSources ?? {})) {
      const key = method as PaymentMethod;
      funds.set(key, (funds.get(key) ?? 0) - amount);
    }
  }
  const selected = Object.fromEntries(input.lines.map(line => [line.orderItemId, line.quantity]));
  if (!input.lines.length || Object.keys(selected).length !== input.lines.length || refundPreviewCents(sale, selected) == null) {
    throw new Error("Invalid return");
  }
  const lines = input.lines.map(line => {
    const id = line.orderItemId;
    const item = sale.items.find(i => i.id === id);
    const selectedUnits = units(line.quantity);
    const count = (returned.get(id) ?? 0) + selectedUnits;
    if (!item || !fitsUnit(line.quantity, item.unit) || count > units(item.quantity) || selectedUnits < 1 || selectedUnits / 1000 !== line.quantity) throw new Error("nothing to refund");
    const creditedCents = credited.get(id) ?? 0;
    const amountCents = Math.max(0, prorate(net(item), count, units(item.quantity)) - creditedCents);
    returned.set(id, count);
    return { ...line, creditedCents, amountCents, remainingCents: net(item) - creditedCents - amountCents,
      remainingQuantity: (units(item.quantity) - count) / 1000 };
  });
  const amountCents = lines.reduce((sum, l) => sum + l.amountCents, 0);
  const remaining = [...funds.values()].reduce((sum, x) => sum + x, 0);
  const method = input.refundMethod;
  if (amountCents > remaining || remaining !== cents(sale.total) - cents(sale.refundedAmount ?? 0)) throw new Error("Inconsistent receipt");
  const sources: RefundQuote["sources"] = {};
  let alternate = false;
  if (amountCents && method !== "original" && (funds.get(method) ?? 0) >= amountCents) {
    sources[method] = amountCents;
  } else if (amountCents) {
    if (method !== "original") {
      if (method !== "store_credit" || !input.reason?.trim() || funds.get("debt")) throw new Error("Check refund method");
      alternate = true;
    }
    let base = 0;
    let allocated = 0;
    for (const key of [...funds.keys()].sort()) {
      base += funds.get(key)!;
      const target = prorate(amountCents, base, remaining);
      if (target > allocated) sources[key] = target - allocated;
      allocated = target;
    }
  }
  const payments: RefundQuote["payments"] = alternate
    ? [{ method: "store_credit", amountCents }]
    : Object.entries(sources).map(([key, amountCents]) => ({ method: key as PaymentMethod, amountCents }));
  if (payments.some(p => p.method === "store_credit" && !customer?.active
    || p.method === "debt" && (!customer || p.amountCents > cents(customer.totalDebt)))) throw new Error("Check customer balance");
  return {
    quoteId: JSON.stringify([sale.id, input.cashSessionId, history.map(o => o.id), customerId, lines, payments, replacement?.id]),
    amountCents, lines, payments, sources, alternate, customerId,
    fullyReturned: sale.items.every(i => returned.get(i.id) === units(i.quantity)),
    exchangeOrderId: replacement?.id, exchangeDifferenceCents: replacement ? cents(replacement.total) - amountCents : null,
  };
}
