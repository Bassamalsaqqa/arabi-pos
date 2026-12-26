import type { Customer, CustomerDebtAging, PageResult, StatementRows, StatementSection } from "@/types";
import { addDays, defaultTimeZone, storeDay } from "@/utils/storeTime";
import { getCurrentStore } from "./_utils";
import { customerDebts, customerStoreCreditMovements, orders } from "./mockData";

const zone = () => getCurrentStore()?.settings?.localization.timezone ?? defaultTimeZone;
const cents = (amount: number) => Math.round(amount * 100);
const pageSize = 50;

interface Posting {
  storeId: string;
  customerId?: string;
  createdAt: string;
  id: string;
}

// Mock postings are prepended. Stable sort preserves posting order for timestamp ties.
function newest<T extends Posting>(customer: Customer, rows: T[]) {
  return rows.filter(row => row.customerId === customer.id && row.storeId === customer.storeId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function statementPage<K extends StatementSection>(customer: Customer, section: K, cursor?: string): PageResult<StatementRows[K]> {
  const scope = [customer.storeId, customer.id, section];
  const key = (row: Posting) => JSON.stringify([...scope, row.id]);
  function page<T extends Posting, R>(source: T[], project: (row: T) => R): PageResult<R> {
    const entries = newest(customer, source);
    const start = cursor === undefined ? 0 : entries.findIndex(row => key(row) === cursor) + 1;
    if (cursor !== undefined && !start) throw new Error("customer/invalid-cursor");
    const rows = entries.slice(start, start + pageSize);
    return { rows: rows.map(project), nextCursor: entries.length > start + pageSize ? key(rows[rows.length - 1]) : null };
  }

  const read: { [S in StatementSection]: () => PageResult<StatementRows[S]> } = {
    movements: () => page(customerDebts, row => ({ ...row })),
    storeCreditMovements: () => page(customerStoreCreditMovements, row => ({ ...row })),
    orders: () => page(orders, ({ id, storeId, customerId, receiptNumber, createdAt, total }) =>
      ({ id, storeId, customerId, receiptNumber, createdAt, total })),
  };
  const load: () => PageResult<StatementRows[K]> = read[section];
  return load();
}

// Locate the last whole second of a local day without assuming a fixed UTC offset or a 24-hour day.
export function openingDueAt(day: string, terms: number) {
  const timeZone = zone();
  const due = addDays(day, terms);
  const midnight = Date.parse(addDays(due, 1)) / 1000;
  let low = midnight - 86400;
  let high = midnight + 86400;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (storeDay(timeZone, new Date(middle * 1000)) <= due) low = middle;
    else high = middle;
  }
  return new Date(low * 1000).toISOString();
}

export function mockAging(customer: Customer, asOf: Date): CustomerDebtAging {
  const rows = newest(customer, customerDebts).reverse();
  // Both collection returns and unreceived-payment corrections point at the cancelled collection.
  const offsets = new Set(rows.map(row => row.reversalOfId).filter(Boolean));
  const charges = new Map<string, { remaining: number; dueAt?: string }>();
  for (const row of rows) {
    if (row.reversalOfId || offsets.has(row.id)) continue;
    let amount = cents(row.amount);
    if (row.type === "charge") {
      charges.set(row.orderId ?? row.id, { remaining: amount, dueAt: row.dueAt });
      continue;
    }
    if (row.orderId) {
      const source = orders.find(order => order.storeId === customer.storeId && order.id === row.orderId)?.refundOfOrderId ?? row.orderId;
      const charge = charges.get(source);
      if (charge) {
        const applied = Math.min(amount, charge.remaining);
        charge.remaining -= applied;
        amount -= applied;
      }
    }
    // Collections and any residual from an older ambiguous return settle oldest principal first.
    for (const charge of charges.values()) {
      if (!amount) break;
      const applied = Math.min(amount, charge.remaining);
      charge.remaining -= applied;
      amount -= applied;
    }
  }

  const timeZone = zone();
  const today = Date.parse(storeDay(timeZone, asOf));
  const buckets = { current: 0, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
  for (const { remaining, dueAt } of charges.values()) {
    if (!remaining) continue;
    if (!dueAt || Date.parse(dueAt) >= asOf.getTime()) {
      buckets.current += remaining;
      continue;
    }
    const days = (today - Date.parse(storeDay(timeZone, dueAt))) / 86400000;
    buckets[days <= 30 ? "days1To30" : days <= 60 ? "days31To60" : "days61Plus"] += remaining;
    buckets.overdue += remaining;
  }
  return {
    current: buckets.current / 100, overdue: buckets.overdue / 100,
    days1To30: buckets.days1To30 / 100, days31To60: buckets.days31To60 / 100, days61Plus: buckets.days61Plus / 100,
  };
}
