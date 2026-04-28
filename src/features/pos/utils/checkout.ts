import type { CreateOrderInput } from "@/services/api/orders";
import type { Payment } from "@/types";
import type { PosCartSnapshot } from "../types";
import { cartTotal, lineTotal } from "./cart";

export function buildPosOrderInput(cart: PosCartSnapshot, cashierId: string, cashSessionId: string): CreateOrderInput {
  const total = cartTotal(cart.lines, cart.discount);
  const payment: Omit<Payment, "id"> = {
    method: cart.paymentMethod,
    amount: total,
    ...(cart.paymentMethod === "cash" ? { tenderedAmount: cart.cashReceived, changeAmount: cart.changeDue } : {}),
    ...(cart.paymentMethod === "debt" ? { customerId: cart.customerId } : {}),
  };

  return {
    cashierId,
    cashSessionId,
    items: cart.lines.map((line) => ({
      productId: line.product.id,
      name: line.product.name,
      unitPrice: line.product.price,
      quantity: line.quantity,
      modifiers: line.modifiers.map((modifier) => ({ ...modifier })),
      lineTotal: lineTotal(line),
    })),
    discount: cart.discount || 0,
    payments: [payment],
    customerId: cart.paymentMethod === "debt" ? cart.customerId : undefined,
  };
}
