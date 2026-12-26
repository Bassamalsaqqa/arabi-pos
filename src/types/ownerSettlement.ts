import type { CustomerLabel, DiscountInput, OrderItem, OrderItemModifier, Payment, ProductUnit } from "@/types";

export interface PaymentReview {
  reference: string;
  reviewId: string;
}

export type SaleReviewStatus =
  | { state: "none" | "unavailable" }
  | { state: "waiting" | "approved"; review: PaymentReview };

export interface ReviewDiscount extends Pick<DiscountInput, "type" | "value" | "reasonCode"> {
  reasonNote: string | null;
  amount: number;
}

interface ReviewItem extends Pick<OrderItem, "name" | "nameAr" | "sku" | "barcode" | "quantity" | "unitPrice" | "lineTotal"> {
  unit: ProductUnit;
  modifiers: Pick<OrderItemModifier, "name" | "nameAr" | "priceDelta">[];
  discount: ReviewDiscount | null;
  orderDiscountShare: number;
  netTotal: number;
}

export type CashierPayment = {
  reviewId: string;
  cashier: string;
  register: string | null;
  customer: string | null;
  customerLabel?: CustomerLabel;
  payments: (Pick<Payment, "method" | "amount" | "tenderedAmount" | "changeAmount"> & {
    terminalReference?: string | null;
  })[];
} & ({
  kind: "sale";
  items: ReviewItem[];
  subtotal: number;
  orderDiscount: ReviewDiscount | null;
  discount: number;
  discountApprovalRequired: boolean;
  total: number;
} | {
  kind: "collection";
  items: [];
});

export interface ConfirmCashierPayment extends PaymentReview {
  password: string;
  verified: true;
  reason: string;
}
