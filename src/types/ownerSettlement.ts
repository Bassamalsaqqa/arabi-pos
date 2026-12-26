export interface PaymentReview {
  reference: string;
  reviewId: string;
}

export interface CashierPayment {
  reviewId: string;
  kind: "sale" | "collection";
  cashier: string;
  register: string | null;
  customer: string | null;
  items: { name: string; nameAr?: string; unit: string; quantity: number }[];
  payments: {
    method: "cash" | "card";
    amount: number;
    tenderedAmount?: number;
    changeAmount?: number;
    terminalReference?: string;
  }[];
}

export interface ConfirmCashierPayment extends PaymentReview {
  password: string;
  verified: true;
  reason: string;
}
