import type { DiscountInput, OrderItemModifier, PaymentMethod, Product } from "@/types";
import type { CartLine, PosCartSnapshot } from "../types";

export function makeCartLineKey(productId: string, modifiers: OrderItemModifier[] = []) {
  return `${productId}::${modifiers.map((modifier) => modifier.optionId).sort().join(",")}`;
}

export function lineUnitPrice(line: CartLine) {
  return line.product.price + line.modifiers.reduce((sum, modifier) => sum + modifier.priceDelta, 0);
}

export function lineTotal(line: CartLine) {
  return lineUnitPrice(line) * line.quantity;
}

export function discountAmount(base: number, discount?: DiscountInput) {
  if (!discount || discount.value <= 0) return 0;
  const amount = discount.type === "percentage" ? base * discount.value / 100 : discount.value;
  return Math.min(Math.max(0, amount), Math.max(0, base));
}

export function lineDiscountAmount(line: CartLine) {
  return discountAmount(lineTotal(line), line.discount);
}

export function lineNetTotal(line: CartLine) {
  return Math.max(0, lineTotal(line) - lineDiscountAmount(line));
}

export function cartSubtotal(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

export function cartDiscount(lines: CartLine[], orderDiscount?: DiscountInput) {
  const lineDiscounts = lines.reduce((sum, line) => sum + lineDiscountAmount(line), 0);
  return lineDiscounts + discountAmount(cartSubtotal(lines) - lineDiscounts, orderDiscount);
}

export function cartTotal(lines: CartLine[], orderDiscount?: DiscountInput) {
  return Math.max(0, cartSubtotal(lines) - cartDiscount(lines, orderDiscount));
}

export function cashChangeDue(total: number, received: number) {
  return Math.max(0, Math.max(0, received || 0) - Math.max(0, total || 0));
}

export function cashRemaining(total: number, received: number) {
  return Math.max(0, Math.max(0, total || 0) - Math.max(0, received || 0));
}

/**
 * Quick-tender presets for the cash drawer.
 * First entry is always the exact amount due. Remaining entries are
 * common ILS notes (10/20/50/100/200) that cover the balance.
 * Notes that don't cover the total are filtered out so the cashier
 * can't accidentally short-tender by tapping a small note.
 */
export function cashTenderOptions(total: number): number[] {
  const safeTotal = Math.max(0, total || 0);
  if (safeTotal === 0) return [];
  const NOTES = [10, 20, 50, 100, 200];
  const usable = NOTES.filter((note) => note >= safeTotal);
  // De-dup in case the exact total equals a note value.
  return Array.from(new Set<number>([safeTotal, ...usable]));
}

export function addProductLine(lines: CartLine[], product: Product, modifiers: OrderItemModifier[] = []) {
  const key = makeCartLineKey(product.id, modifiers);
  const existing = lines.find((line) => line.key === key);

  if (existing) {
    return lines.map((line) => (line.key === key ? { ...line, quantity: line.quantity + 1 } : line));
  }

  return [...lines, { key, product, quantity: 1, modifiers }];
}

export function updateLineQuantity(lines: CartLine[], key: string, delta: number) {
  return lines
    .map((line) => (line.key === key ? { ...line, quantity: Math.max(0, line.quantity + delta) } : line))
    .filter((line) => line.quantity > 0);
}

export function removeCartLine(lines: CartLine[], key: string) {
  return lines.filter((line) => line.key !== key);
}

export function hasDebtCustomerRequirement(paymentMethod: PaymentMethod, customerId?: string) {
  return (paymentMethod === "debt" || paymentMethod === "store_credit") && !customerId;
}

export function canCompleteCart(snapshot: PosCartSnapshot, hasOpenSession: boolean) {
  if (snapshot.lines.length === 0 || !hasOpenSession) return false;
  const total = cartTotal(snapshot.lines, snapshot.orderDiscount);
  const paidSoFar = (snapshot.payments || []).reduce((s, p) => s + p.amount, 0);
  const remainingDue = Math.max(0, total - paidSoFar);

  if ((snapshot.payments || []).length === 0) {
    if (hasDebtCustomerRequirement(snapshot.paymentMethod, snapshot.customerId)) return false;
    if (snapshot.paymentMethod === "cash") {
      return cashRemaining(total, snapshot.cashReceived) === 0;
    }
    return true;
  }

  if (snapshot.payments.some((p) => (p.method === "debt" || p.method === "store_credit") && !p.customerId) && !snapshot.customerId) return false;
  return remainingDue === 0;
}
