import { useMemo, useState } from "react";
import type { OrderItemModifier, PaymentMethod, Product } from "@/types";
import {
  addProductLine,
  cashChangeDue,
  cartSubtotal,
  cartTotal,
  removeCartLine,
  updateLineQuantity,
} from "../utils/cart";
import type { CartLine, PendingPayment, PosCartSnapshot } from "../types";

export function usePosCart(hasOpenSession: boolean) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discount, setDiscountState] = useState(0);
  const [paymentMethod, setPaymentMethodState] = useState<PaymentMethod>("cash");
  const [cashReceived, setCashReceivedState] = useState(0);
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [payments, setPayments] = useState<PendingPayment[]>([]);

  const subtotal = useMemo(() => cartSubtotal(lines), [lines]);
  const total = useMemo(() => cartTotal(lines, discount), [lines, discount]);
  const paidSoFar = useMemo(() => payments.reduce((s, p) => s + p.amount, 0), [payments]);
  const remainingDue = Math.max(0, total - paidSoFar);

  // Cash received specifically against the *current* unpaid balance via the cash tab.
  const effectiveCashReceived = paymentMethod === "cash" ? cashReceived : 0;
  const changeDue = paymentMethod === "cash" ? cashChangeDue(remainingDue, effectiveCashReceived) : 0;

  const snapshot: PosCartSnapshot = useMemo(
    () => ({
      lines,
      discount,
      paymentMethod,
      cashReceived: effectiveCashReceived,
      changeDue,
      customerId,
      payments,
    }),
    [lines, discount, paymentMethod, effectiveCashReceived, changeDue, customerId, payments],
  );

  // Can complete: have lines, open session, debt requires customer, fully paid.
  const canComplete = (() => {
    if (lines.length === 0 || !hasOpenSession) return false;
    if (payments.some((p) => p.method === "debt") && !customerId && !payments.find((p) => p.method === "debt")?.customerId) {
      return false;
    }
    // single-payment fast path: pay full remaining via current method tab
    if (payments.length === 0) {
      if (paymentMethod === "debt" && !customerId) return false;
      if (paymentMethod === "cash") {
        return effectiveCashReceived >= total && total > 0;
      }
      return total > 0;
    }
    // multi-payment path: balance must be zero
    return remainingDue === 0;
  })();

  const resetCart = () => {
    setLines([]);
    setDiscountState(0);
    setPaymentMethodState("cash");
    setCashReceivedState(0);
    setCustomerId(undefined);
    setPayments([]);
  };

  const setDiscount = (value: number) => {
    setDiscountState(Math.max(0, value || 0));
    setPayments([]); // recalculate
  };
  const addProduct = (product: Product, modifiers: OrderItemModifier[] = []) => {
    setLines((prev) => addProductLine(prev, product, modifiers));
    setPayments([]);
  };
  const updateQuantity = (key: string, delta: number) => {
    setLines((prev) => updateLineQuantity(prev, key, delta));
    setPayments([]);
  };
  const removeLine = (key: string) => {
    setLines((prev) => removeCartLine(prev, key));
    setPayments([]);
  };
  const clearCart = resetCart;
  const voidCart = resetCart;

  const restoreSnapshot = (next: PosCartSnapshot) => {
    setLines(next.lines);
    setDiscountState(next.discount);
    setPaymentMethodState(next.paymentMethod);
    setCashReceivedState(0);
    setCustomerId(next.customerId);
    setPayments([]);
  };

  const setPaymentMethod = (method: PaymentMethod) => {
    setPaymentMethodState(method);
    setCashReceivedState(0);
  };

  /** Add a partial payment toward the remaining balance (split tender). */
  const addSplitPayment = (method: PaymentMethod, amount: number, opts?: { customerId?: string; tenderedAmount?: number; changeAmount?: number }) => {
    const safe = Math.max(0, Math.min(amount, remainingDue));
    if (safe <= 0) return;
    setPayments((prev) => [...prev, { method, amount: safe, ...opts }]);
    setCashReceivedState(0);
  };

  const removeSplitPayment = (index: number) => {
    setPayments((prev) => prev.filter((_, i) => i !== index));
  };

  return {
    lines,
    discount,
    paymentMethod,
    customerId,
    payments,
    paidSoFar,
    remainingDue,
    subtotal,
    total,
    cashReceived: effectiveCashReceived,
    changeDue,
    canComplete,
    snapshot,
    addProduct,
    updateQuantity,
    removeLine,
    clearCart,
    voidCart,
    setDiscount,
    setPaymentMethod,
    setCashReceived: (value: number) => setCashReceivedState(Math.max(0, value || 0)),
    setCustomerId,
    addSplitPayment,
    removeSplitPayment,
    restoreSnapshot,
  };
}
