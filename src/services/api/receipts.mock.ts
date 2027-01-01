import { cents } from "@/features/pos/utils/cart";
import type { Order, ReceiptFilters, ReceiptPage, ReceiptRow } from "@/types";
import { storeDay } from "@/utils/storeTime";
import { getCurrentStore, getCurrentStoreId } from "./_utils";
import { customers, orders } from "./mockData";

export function branchDay(date: Date | string = new Date()) {
  return storeDay(getCurrentStore()?.settings?.localization.timezone, date);
}

export function postingSign(order: Order, from?: string, to?: string) {
  const day = branchDay(order.createdAt);
  const voidDay = order.status === "voided" ? branchDay(order.voidedAt ?? order.createdAt) : null;
  if (from && day < from) return voidDay && voidDay >= from && (!to || voidDay <= to) ? -1 : 0;
  if ((to && day > to) || (voidDay && (!to || voidDay <= to))) return 0;
  return 1;
}

export function matchingReceipts(filters: ReceiptFilters = {}) {
  const sid = getCurrentStoreId();
  const from = filters.from ?? (filters.today ? branchDay() : undefined);
  const to = filters.to ?? (filters.today ? branchDay() : undefined);
  const term = filters.search?.trim().toLowerCase();
  const source = orders.find(o => filters.exchangeFor && o.id === filters.exchangeFor && o.storeId === sid);
  const linked = new Set(orders.filter(o => o.storeId === sid).map(o => o.exchangeOrderId));
  return orders.filter(order => {
    if (order.storeId !== sid || (filters.status && order.status !== filters.status)) return false;
    if ((filters.id && order.id !== filters.id) || (filters.customerId && filters.customerId !== order.customerId)
      || (filters.sessionId && filters.sessionId !== order.cashSessionId) || (filters.cashierId && filters.cashierId !== order.cashierId)) return false;
    if (filters.exchangeFor && (!source || order.id === source.id || order.status !== "completed" || order.refundOfOrderId
      || linked.has(order.id) || (source.customerId && order.customerId && source.customerId !== order.customerId))) return false;
    if (filters.kind) {
      const sign = postingSign(order, from, to);
      if (!sign || (filters.kind !== "posted" && (sign < 0 || !!order.refundOfOrderId !== (filters.kind === "return")))) return false;
      if (filters.kind === "discount" && !order.discount) return false;
    } else {
      const day = branchDay((filters.status === "voided" && order.voidedAt) || order.createdAt);
      if ((from && day < from) || (to && day > to)) return false;
    }
    if (filters.productId && !order.items.some(item => item.productId === filters.productId)) return false;
    if (filters.categoryId && !order.items.some(item => item.categoryIdSnapshot === filters.categoryId)) return false;
    if (filters.method && !order.payments.some(payment => payment.method === filters.method)) return false;
    if (!term) return true;
    const party = customers.find(row => row.storeId === sid && row.id === order.customerId);
    return [order.receiptNumber, party?.name, party?.phone, ...order.items.flatMap(item => [item.name, item.nameAr])]
      .some(value => value?.toLowerCase().includes(term));
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function receiptPage(filters: ReceiptFilters, cursor?: string): ReceiptPage {
  const start = Number(cursor ?? 0);
  const end = start + (filters.limit ?? 40);
  const all = matchingReceipts(filters);
  let netSales = 0, matched = 0;
  const rows: ReceiptRow[] = [];
  all.forEach((order, index) => {
    const sign = filters.kind ? postingSign(order, filters.from, filters.to) : order.status === "voided" ? 0 : 1;
    let amount = cents(filters.kind === "discount" ? order.discount : order.total);
    if (filters.method) amount = order.payments.reduce((n, p) => p.method === filters.method ? n + cents(p.amount) : n, 0);
    if (filters.productId || filters.categoryId) amount = order.items.filter(i => filters.productId
      ? filters.productId === i.productId : filters.categoryId === i.categoryIdSnapshot)
      .reduce((n, i) => n + cents(i.lineTotal) - cents(i.discountShare ?? 0), 0);
    netSales += sign * cents(order.total);
    const voids = !filters.kind && filters.status === "voided";
    const postedAt = (voids || sign < 0) && order.voidedAt ? order.voidedAt : order.createdAt;
    const matchedAmount = (voids ? 1 : sign) * amount;
    matched += matchedAmount;
    if (index >= start && index < end) rows.push({
      id: order.id, receiptNumber: order.receiptNumber, createdAt: order.createdAt, cashierName: order.cashierName,
      cashSessionId: order.cashSessionId, status: order.status, total: order.total, refundedAmount: order.refundedAmount,
      refundOfOrderId: order.refundOfOrderId, methods: [...new Set(order.payments.map(p => p.method))], postedAt, matchedAmount: matchedAmount / 100,
      customerName: customers.find(c => c.id === order.customerId && c.storeId === order.storeId)?.name,
    });
  });
  return { rows, nextCursor: all.length > end ? String(end) : null,
    control: start ? null : { receipts: all.length, netSales: netSales / 100, matchedAmount: matched / 100 } };
}

type CsvCell = string | number | null | undefined | { money: number };

export function mockCsv(filename: string, rows: CsvCell[][]) {
  const cell = (value: CsvCell) => {
    if (value && typeof value === "object") return '"' + value.money.toFixed(2) + '"';
    const text = typeof value === "string" && /^[=+\-@]/.test(value.trimStart()) ? "'" + value : String(value ?? "");
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return { filename, content: "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") };
}
