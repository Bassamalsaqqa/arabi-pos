import type { OrderItemModifier, PaymentMethod, Product } from "@/types";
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

export function cartSubtotal(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

export function cartTotal(lines: CartLine[], discount: number) {
  return Math.max(0, cartSubtotal(lines) - Math.max(0, discount || 0));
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
  return paymentMethod === "debt" && !customerId;
}

export function canCompleteCart(snapshot: PosCartSnapshot, hasOpenSession: boolean) {
  return snapshot.lines.length > 0 && hasOpenSession && !hasDebtCustomerRequirement(snapshot.paymentMethod, snapshot.customerId);
}
