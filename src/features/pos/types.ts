import type { DiscountInput, OrderItemModifier, Product } from "@/types";
import type { PaymentMethod } from "@/types";

export interface CartLine {
  key: string;
  product: Product;
  quantity: number;
  modifiers: OrderItemModifier[];
  discount?: DiscountInput;
}

export interface PendingPayment {
  method: PaymentMethod;
  amount: number;
  customerId?: string;
  tenderedAmount?: number;
  changeAmount?: number;
}

export interface PosCartSnapshot {
  lines: CartLine[];
  orderDiscount?: DiscountInput;
  paymentMethod: PaymentMethod;
  cashReceived: number;
  changeDue: number;
  customerId?: string;
  /** Partial payments already taken (split tender). Empty for single-tender sales. */
  payments: PendingPayment[];
}

export interface TerminalState {
  terminalConfirmed: boolean;
  terminalReference: string;
}

export const unconfirmed = { terminalConfirmed: false, terminalReference: "" };
