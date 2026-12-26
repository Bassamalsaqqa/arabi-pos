import { allocateCards, type MockQuote } from "./cardAllocation.mock";
import { fitsReturnQuantity, toWesternDigits } from "@/utils/numbers";
import type { Customer, CustomerLabel, Order, PaymentMethod, RefundQuote } from "@/types";
import { cents } from "@/features/pos/utils/cart";
import { prorate, refundPreviewCents } from "@/features/pos/utils/refundPreview";
import type { CreateRefundInput } from "./orders";
import { customers, customerDebts, orders } from "./mockData";
import { returnPending } from "./collectionReturns.mock";
import { returnStock } from "./stock.mock";
import { getCurrentStore, getCurrentStoreId } from "./_utils";

export function customerLabel(customer?: Customer): CustomerLabel | undefined {
  if (!customer) return;
  const digits = toWesternDigits(customer.phone ?? "").replace(/\D/g, "");
  return { name: customer.name, phoneEnding: digits.length >= 7 ? digits.slice(-4) : undefined, code: customer.id.slice(-6).toUpperCase() };
}

const units = (quantity: number) => Math.round(quantity * 1000);

// Collections pay the oldest balance. A return or void pays only its source.
export function outstandingDebt(sale: Order, customer?: Customer) {
  if (!customer) throw new Error("Check customer balance");
  const rows = customerDebts.filter(row => row.storeId === sale.storeId && row.customerId === customer.id).reverse();
  const reversed = new Set(rows.map(row => row.reversalOfId).filter(Boolean));
  const balances = new Map<string, number>();
  let charged = 0;
  for (const row of rows) {
    if (row.reversalOfId || reversed.has(row.id)) continue;
    let amount = cents(row.amount);
    if (row.type === "charge") {
      if (row.orderId === sale.id) charged += amount;
      balances.set(row.orderId ?? row.id, amount);
      continue;
    }
    const original = row.orderId && (orders.find(order => order.storeId === sale.storeId && order.id === row.orderId)?.refundOfOrderId ?? row.orderId);
    for (const [key, remaining] of balances) {
      if (original && original !== key) continue;
      const applied = Math.min(remaining, amount);
      balances.set(key, remaining - applied);
      amount -= applied;
      if (!amount) break;
    }
    if (amount) throw new Error("Check debt history");
  }
  const expected = sale.payments.reduce((sum, p) => p.method === "debt" ? sum + cents(p.amount) : sum, 0);
  if (charged !== expected || [...balances.values()].reduce((sum, n) => sum + n, 0) !== cents(customer.totalDebt)) {
    throw new Error("Check debt history");
  }
  return balances.get(sale.id) ?? 0;
}

function net(item: Order["items"][number]) {
  return cents(item.lineTotal) - (item.discountShare == null
    ? cents(item.lineDiscount ?? 0) + cents(item.orderDiscountShare ?? 0)
    : cents(item.discountShare));
}

export function mockQuote(input: CreateRefundInput): MockQuote {
  const storeId = getCurrentStoreId();
  const sale = orders.find(o => o.storeId === storeId && o.id === input.originalOrderId);
  if (!sale || sale.refundOfOrderId || !["completed", "partially_refunded"].includes(sale.status)) {
    throw new Error("nothing to refund");
  }
  if (sale.customerId && sale.payments.some(p => p.method === "debt") && returnPending(sale.customerId)) throw new Error("return/pending");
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
    if (!item || !fitsReturnQuantity(line.quantity, item) || count > units(item.quantity) || selectedUnits < 1 || selectedUnits / 1000 !== line.quantity) throw new Error("nothing to refund");
    const creditedCents = credited.get(id) ?? 0;
    const amountCents = Math.max(0, prorate(net(item), count, units(item.quantity)) - creditedCents);
    returned.set(id, count);
    return { ...line, creditedCents, amountCents, remainingCents: net(item) - creditedCents - amountCents,
      remainingQuantity: (units(item.quantity) - count) / 1000 };
  });
  returnStock(sale, lines);
  const amountCents = lines.reduce((sum, l) => sum + l.amountCents, 0);
  const remaining = [...funds.values()].reduce((sum, x) => sum + x, 0);
  const method = input.refundMethod;
  if (amountCents > remaining || remaining !== cents(sale.total) - cents(sale.refundedAmount ?? 0)) throw new Error("Inconsistent receipt");
  const sources: RefundQuote["sources"] = {};
  let alternate = false;
  if (amountCents && method !== "original" && (funds.get(method) ?? 0) >= amountCents) {
    sources[method] = amountCents;
  } else if (amountCents) {
    let base = 0;
    let allocated = 0;
    for (const key of [...funds.keys()].sort()) {
      base += funds.get(key)!;
      const target = prorate(amountCents, base, remaining);
      if (target > allocated) sources[key] = target - allocated;
      allocated = target;
    }
  }
  let payouts = { ...sources };
  const collected = sources.debt ? Math.max(0, sources.debt - outstandingDebt(sale, customer)) : 0;
  if (collected > 0) {
    if (method !== "cash" && method !== "store_credit") throw new Error("Part of the debt was collected. Select a payout.");
    payouts.debt = (payouts.debt ?? 0) - collected;
    payouts[method] = (payouts[method] ?? 0) + collected;
    alternate = true;
  } else if (amountCents && method !== "original" && sources[method] !== amountCents) {
    if (method !== "store_credit" || sources.debt) throw new Error("Check refund method");
    payouts = { store_credit: amountCents };
    alternate = true;
  }
  if (alternate && !input.reason?.trim()) throw new Error("Explain the alternate payout");
  const payments = Object.entries(payouts).filter(([, amount]) => amount > 0)
    .map(([key, amountCents]) => ({ method: key as PaymentMethod, amountCents }));
  const enabled = getCurrentStore()?.settings?.payments;
  if (alternate && payouts.cash && enabled?.cashEnabled === false) throw new Error("Cash is disabled");
  if (payments.some(p => p.method === "store_credit" && (!customer?.active || enabled?.storeCreditEnabled === false)
    || p.method === "debt" && (!customer || p.amountCents > cents(customer.totalDebt)))) throw new Error("Check customer balance");
  const parts = allocateCards(sale, history, sources.card ?? 0);
  const cardDestinations = payouts.card ? parts : parts && [];
  const cardSources = parts?.map(({ paymentId, amountCents }) => ({ paymentId, amountCents }));
  return {
    cardDestinations, cardSources,
    quoteId: JSON.stringify([sale.id, input.cashSessionId, history.map(o => o.id), customerId, customerLabel(customer), lines, payments, replacement?.id, cardSources, cardDestinations]),
    amountCents, lines, payments, sources, alternate, customerId, customerLabel: customerLabel(customer),
    fullyReturned: sale.items.every(i => returned.get(i.id) === units(i.quantity)),
    exchangeOrderId: replacement?.id, replacementReceiptNumber: replacement?.receiptNumber, exchangeDifferenceCents: replacement ? cents(replacement.total) - amountCents : null,
  };
}
