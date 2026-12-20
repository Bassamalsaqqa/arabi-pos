import type { Order } from "@/types";

const cents = (value: number) => Math.round(value * 100);

// Interim match for OrderReversalService. Require the saved allocation and
// refuse to quote inconsistent historical receipts. The server still posts.
export function refundPreviewCents(order: Pick<Order, "items" | "total">, selected: Record<string, number>): number | null {
  let original = 0;
  let refund = 0;
  for (const item of order.items) {
    const net = cents(item.lineTotal) - cents(item.lineDiscount ?? 0) - cents(item.orderDiscountShare ?? 0);
    const units = Math.round(item.quantity * 1000);
    const count = Math.round((selected[item.id] ?? 0) * 1000);
    if (!Number.isSafeInteger(net * count) || net < 0 || units <= 0 || count < 0 || count > units) return null;
    original += net;
    refund += Math.round(net * count / units);
  }
  return original === cents(order.total) && Number.isSafeInteger(refund) ? refund : null;
}
