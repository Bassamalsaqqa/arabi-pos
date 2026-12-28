import { cents } from "./cart";
import type { CustomerLabel, Order, PaymentMethod, RefundQuote, StoreLocale } from "@/types";
import { catalogName, stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit } from "@/utils/numbers";

export function cardAmount(parts: { method: PaymentMethod; amount: number }[]) {
  return parts.reduce((sum, p) => sum + (p.method === "card" ? cents(p.amount) : 0), 0) / 100;
}

export function receiptCustomer(label: CustomerLabel) {
  const suffix = label.phoneEnding ? "••••" + label.phoneEnding : "#" + label.code;
  return label.name + " · \u2066" + suffix + "\u2069";
}

/** Keep the cashier and approver on the same quoted quantities, including mixed baskets. */
export function measuredRefundReview(order: Order, quote: RefundQuote, locale: StoreLocale, boxLabel: string) {
  const items = new Map(order.items.map(item => [item.id, item]));
  if (!quote.lines.some(line => measuredUnit(items.get(line.orderItemId)?.unit))) return [];
  return quote.lines.flatMap(line => {
    const item = items.get(line.orderItemId);
    if (!item) return [];
    const name = [stockLabel(catalogName(item, locale), item), ...item.modifiers.map(m => catalogName(m, locale))].join(" · ");
    const quantity = formatQuantity(line.quantity, item.unit, locale) + (item.unit === "box" ? " " + boxLabel : "");
    return [{ id: item.id, name, quantity, amount: line.amountCents / 100 }];
  });
}
