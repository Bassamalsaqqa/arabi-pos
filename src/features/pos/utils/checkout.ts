import type { CreateOrderInput } from "@/services/api/orders";
import type { Payment } from "@/types";
import type { PosCartSnapshot } from "../types";
import { cartTotal, lineTotal, cashRemaining, paymentTotal } from "./cart";

export function buildPosOrderInput(cart: PosCartSnapshot, cashierId: string, cashSessionId: string, idempotencyKey?: string): CreateOrderInput {
  const total = cartTotal(cart.lines, cart.orderDiscount);
  const paidSoFar = paymentTotal(cart.payments);
  const remaining = cashRemaining(total, paidSoFar);

  const payments: Array<Omit<Payment, "id">> = cart.payments.map((p) => ({ ...p }));

  // Add the "current tab" payment for the unpaid remainder, if any.
  if (remaining > 0) {
    const finalPayment: Omit<Payment, "id"> = {
      method: cart.paymentMethod,
      amount: remaining,
      ...(cart.paymentMethod === "card" && cart.terminal ? {
        terminalConfirmed: cart.terminal.terminalConfirmed,
        terminalReference: cart.terminal.terminalReference.trim() || undefined,
      } : {}),
      ...(cart.paymentMethod === "cash"
        ? { tenderedAmount: cart.cashReceived, changeAmount: cart.changeDue }
        : {}),
      ...(cart.paymentMethod === "debt" || cart.paymentMethod === "store_credit" ? { customerId: cart.customerId } : {}),
    };
    payments.push(finalPayment);
  }

  return {
    idempotencyKey,
    cashierId,
    cashSessionId,
    heldOrderId: cart.heldOrderId,
    heldClaimKey: cart.heldClaimKey,
    note: cart.note?.trim() || undefined,
    items: cart.lines.map((line) => ({
      productId: line.product.id,
      ...(line.chosenCodes?.length ? { chosenCodes: line.chosenCodes } : {}),
      ...(line.scannedCodes?.length ? { scannedCodes: line.scannedCodes } : {}),
      name: line.product.name, sku: line.product.sku, barcode: line.product.barcode,
      nameAr: line.product.nameAr,
      unit: line.product.unit,
      unitPrice: line.product.price,
      quantity: line.quantity,
      modifiers: line.modifiers.map((modifier) => ({ ...modifier })),
      discount: line.discount,
      lineTotal: lineTotal(line),
    })),
    orderDiscount: cart.orderDiscount,
    payments,
    customerId:
      payments.find((p) => p.method === "debt" || p.method === "store_credit")?.customerId ??
      cart.customerId,
  };
}
