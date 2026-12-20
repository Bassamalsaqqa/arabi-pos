import { moneyText, readMoney } from "@/utils/numbers";
import { useMemo, useState } from "react";
import type { DiscountInput, OrderItemModifier, PaymentMethod, Product } from "@/types";
import {
  addProductLine,
  cashChangeDue,
  cashRemaining,
  paymentTotal,
  canCompleteCart,
  cartSubtotal,
  cartTotal,
  removeCartLine,
  updateLineQuantity,
} from "../utils/cart";
import type { CartLine, PendingPayment, PosCartSnapshot } from "../types";

export function usePosCart(hasOpenSession: boolean) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [orderDiscount, setOrderDiscount] = useState<DiscountInput | undefined>();
  const [paymentMethod, setPaymentMethodState] = useState<PaymentMethod>("cash");
  const [cashText, setCashText] = useState("");
  const cashReceived = readMoney(cashText) ?? 0;
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [payments, setPayments] = useState<PendingPayment[]>([]);

  const subtotal = useMemo(() => cartSubtotal(lines), [lines]);
  const total = useMemo(() => cartTotal(lines, orderDiscount), [lines, orderDiscount]);
  const paidSoFar = useMemo(() => paymentTotal(payments), [payments]);
  const remainingDue = cashRemaining(total, paidSoFar);

  // Cash received specifically against the *current* unpaid balance via the cash tab.
  const effectiveCashReceived = paymentMethod === "cash" ? cashReceived : 0;
  const changeDue = paymentMethod === "cash" ? cashChangeDue(remainingDue, effectiveCashReceived) : 0;

  const snapshot: PosCartSnapshot = useMemo(
    () => ({
      lines,
      orderDiscount,
      paymentMethod,
      cashReceived: effectiveCashReceived,
      changeDue,
      customerId,
      payments,
    }),
    [lines, orderDiscount, paymentMethod, effectiveCashReceived, changeDue, customerId, payments],
  );

  const canComplete = canCompleteCart(snapshot, hasOpenSession);

  const resetCart = () => {
    setLines([]);
    setOrderDiscount(undefined);
    setPaymentMethodState("cash");
    setCashText("");
    setCustomerId(undefined);
    setPayments([]);
  };

  const applyOrderDiscount = (value?: DiscountInput) => {
    setOrderDiscount(value);
    setPayments([]); // recalculate
    setCashText("");
  };
  const applyLineDiscount = (key: string, value?: DiscountInput) => {
    setLines((previous) => previous.map((line) => line.key === key ? { ...line, discount: value } : line));
    setPayments([]);
    setCashText("");
  };
  const addProduct = (product: Product, modifiers: OrderItemModifier[] = []) => {
    setLines((prev) => addProductLine(prev, product, modifiers));
    setPayments([]);
    setCashText("");
  };
  const updateQuantity = (key: string, delta: number) => {
    setLines((prev) => updateLineQuantity(prev, key, delta));
    setPayments([]);
    setCashText("");
  };
  const removeLine = (key: string) => {
    setLines((prev) => removeCartLine(prev, key));
    setPayments([]);
    setCashText("");
  };
  const clearCart = resetCart;
  const voidCart = resetCart;

  const restoreSnapshot = (next: PosCartSnapshot) => {
    setLines(next.lines);
    setOrderDiscount(next.orderDiscount);
    setPaymentMethodState(next.paymentMethod);
    setCashText("");
    setCustomerId(next.customerId);
    setPayments([]);
  };

  const setPaymentMethod = (method: PaymentMethod) => {
    setPaymentMethodState(method);
    setCashText("");
  };

  /** Add a partial payment toward the remaining balance (split tender). */
  const addSplitPayment = (method: PaymentMethod, amount: number, opts?: { customerId?: string; tenderedAmount?: number; changeAmount?: number }) => {
    const safe = Math.max(0, Math.min(amount, remainingDue));
    if (safe <= 0) return;
    setPayments((prev) => [...prev, { method, amount: safe, ...opts }]);
    setCashText("");
  };

  const removeSplitPayment = (index: number) => {
    setPayments((prev) => prev.filter((_, i) => i !== index));
  };

  return {
    lines,
    orderDiscount,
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
    applyOrderDiscount,
    applyLineDiscount,
    setPaymentMethod,
    cashText,
    setCashReceived: (value: number | string) => setCashText(typeof value === "string" ? moneyText(value) : value.toFixed(2)),
    setCustomerId: (nextCustomerId?: string) => {
      setCustomerId(nextCustomerId);
      setPayments((current) => current.filter((payment) => payment.method !== "debt" && payment.method !== "store_credit"));
    },
    addSplitPayment,
    removeSplitPayment,
    restoreSnapshot,
  };
}
