import type { OrderItemModifier, Product } from "@/types";
import type { PaymentMethod } from "@/types";

export interface CartLine {
  key: string;
  product: Product;
  quantity: number;
  modifiers: OrderItemModifier[];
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
  discount: number;
  paymentMethod: PaymentMethod;
  cashReceived: number;
  changeDue: number;
  customerId?: string;
  /** Partial payments already taken (split tender). Empty for single-tender sales. */
  payments: PendingPayment[];
}

export interface HeldCart extends PosCartSnapshot {
  id: string;
  name: string;
  heldAt: string;
}
