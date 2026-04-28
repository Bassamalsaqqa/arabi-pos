import type { OrderItemModifier, Product } from "@/types";
import type { PaymentMethod } from "@/types";

export interface CartLine {
  key: string;
  product: Product;
  quantity: number;
  modifiers: OrderItemModifier[];
}

export interface PosCartSnapshot {
  lines: CartLine[];
  discount: number;
  paymentMethod: PaymentMethod;
  cashReceived: number;
  changeDue: number;
  customerId?: string;
}

export interface HeldCart extends PosCartSnapshot {
  id: string;
  name: string;
  heldAt: string;
}
