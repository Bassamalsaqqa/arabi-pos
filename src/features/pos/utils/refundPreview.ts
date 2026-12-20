import type { Order } from "@/types";

const cents = (value: number) => Math.round(value * 100);

/** Exact nonnegative integer allocation for the explicit demo service. */
export function prorate(amount: number, units: number, total: number): number {
  return Number((BigInt(amount) * BigInt(units) + BigInt(Math.floor(total / 2))) / BigInt(total));
}

/** Receipt validation for demo data. Remote screens always use the API quote. */
export function refundPreviewCents(order: Pick<Order, "items" | "total">, selected: Record<string, number>): number | null {
  let original = 0;
  let refund = 0;
  for (const item of order.items) {
    const share = item.discountShare == null
      ? cents(item.lineDiscount ?? 0) + cents(item.orderDiscountShare ?? 0)
      : cents(item.discountShare);
    const net = cents(item.lineTotal) - share;
    const units = Math.round(item.quantity * 1000);
    const count = Math.round((selected[item.id] ?? 0) * 1000);
    if (![net, count, units].every(Number.isSafeInteger) || share < 0 || net < 0 || units <= 0 || count < 0 || count > units) return null;
    original += net;
    refund += prorate(net, count, units);
  }
  return original === cents(order.total) && Number.isSafeInteger(refund) ? refund : null;
}
