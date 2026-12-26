import { getCurrentStoreId } from "./_utils";
import { runtimeConfig } from "@/config/env";
import type { Order, OrderItem } from "@/types";
import type { CardReturnClaim } from "@/types/cardReturns";
import { cashSessions, customerDebts, customers, orders, products, stockMovements } from "./mockData";
import type { CreateRefundInput, VoidOrderInput } from "./orders";

export interface Reservation {
  storeId: string;
  userId: string;
  customerId?: string;
  key: string;
  claim: CardReturnClaim;
  command: CreateRefundInput | VoidOrderInput;
}

// Demo records normally reset on refresh. Keep just the pending operation and its
// dependencies so a new tab can post through the same code as the original tab.
const prefix = (storeId: string) => "pos.mock.pending-card.v1." + JSON.stringify(storeId) + ".";
const storageKey = (r: Reservation) => prefix(r.storeId) + r.key;

export function trackedAtSale(sale: Order, item: OrderItem) {
  return item.stockTracked ?? stockMovements.some(row => row.storeId === sale.storeId && row.productId === item.productId &&
    row.referenceType === "order" && row.referenceId === sale.id && row.reason === "sale");
}

function snapshot(r: Reservation) {
  const { command, claim, storeId, customerId } = r;
  const sale = orders.find(o => o.storeId === storeId && o.id === claim.orderId)!;
  const refund = "originalOrderId" in command ? command : undefined;
  // Demo movements reset on reload. Keep only the tracking decision needed for this sale.
  const items = sale.items.map(item => item.stockTracked == null && trackedAtSale(sale, item)
    ? { ...item, stockTracked: true } : item);
  const session = cashSessions.find(s => s.storeId === storeId && s.id === claim.cashSessionId)!;
  return {
    reservation: r,
    session: { id: session.id, storeId, openedAt: session.openedAt, openedByUserId: session.openedByUserId,
      openingFloat: session.openingFloat, status: session.status },
    receipts: orders.filter(o => o.storeId === storeId &&
      (o.id === sale.id || o.refundOfOrderId === sale.id || o.id === refund?.exchangeOrderId))
      .map(o => o.id === sale.id ? { ...o, items } : o),
    stock: products.filter(p => p.storeId === storeId && items.some(i => i.stockTracked && i.productId === p.id)),
    buyers: customers.filter(c => c.storeId === storeId && c.id === customerId),
    debts: customerDebts.filter(d => d.storeId === storeId && d.customerId === customerId),
  };
}

function restore<T extends { id: string; storeId: string }>(rows: T[], saved: T[], storeId: string) {
  if (saved.some(row => row.storeId !== storeId)) throw new Error("card-return/pending");
  const ids = new Set(saved.map(row => row.id));
  const others = rows.filter(row => row.storeId !== storeId || !ids.has(row.id));
  rows.splice(0, rows.length, ...saved, ...others);
}

const active = new Map<string, Reservation>();
const durable = runtimeConfig.apiMode === "mock" && typeof window !== "undefined";

export function pendingReservations() {
  const branch = getCurrentStoreId();
  if (durable) {
    for (const key of active.keys()) if (!localStorage.getItem(key)) active.delete(key);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix(branch)) || active.has(key)) continue;
      const data: ReturnType<typeof snapshot> = JSON.parse(localStorage.getItem(key)!);
      const r = data.reservation;
      if (storageKey(r) !== key || r.claim.cashSessionId !== data.session.id) throw new Error("card-return/pending");
      restore(orders, data.receipts, r.storeId);
      restore(cashSessions, [data.session], r.storeId);
      restore(products, data.stock, r.storeId);
      restore(customers, data.buyers, r.storeId);
      restore(customerDebts, data.debts, r.storeId);
      active.set(key, r);
    }
  }
  return [...active.values()].filter(r => r.storeId === branch);
}

export function saveReservation(r: Reservation) {
  const key = storageKey(r);
  if (durable) localStorage.setItem(key, JSON.stringify(snapshot(r)));
  active.set(key, r);
}

export function releaseReservation(r: Reservation) {
  const key = storageKey(r);
  if (durable) localStorage.removeItem(key);
  active.delete(key);
}
