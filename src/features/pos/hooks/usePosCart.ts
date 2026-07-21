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
import type { CartLine, HeldCart, PendingPayment, PosCartSnapshot } from "../types";
import { scopedPreferenceKey } from "@/services/preferences";

const HELD_CARTS_KEY = "pos.heldCarts";

function readHeldCarts(): HeldCart[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(scopedPreferenceKey(HELD_CARTS_KEY));
    return raw ? (JSON.parse(raw) as HeldCart[]) : [];
  } catch {
    return [];
  }
}

function writeHeldCarts(carts: HeldCart[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(scopedPreferenceKey(HELD_CARTS_KEY), JSON.stringify(carts));
}

export function usePosCart(hasOpenSession: boolean) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discount, setDiscountState] = useState(0);
  const [paymentMethod, setPaymentMethodState] = useState<PaymentMethod>("cash");
  const [cashReceived, setCashReceivedState] = useState(0);
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [payments, setPayments] = useState<PendingPayment[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>(readHeldCarts);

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

  const persistHeldCarts = (next: HeldCart[]) => {
    setHeldCarts(next);
    writeHeldCarts(next);
  };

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

  const holdCart = () => {
    if (lines.length === 0) return null;
    const heldCart: HeldCart = {
      ...snapshot,
      id: `held_${Date.now()}`,
      name: `#${heldCarts.length + 1}`,
      heldAt: new Date().toISOString(),
    };
    persistHeldCarts([heldCart, ...heldCarts]);
    resetCart();
    return heldCart;
  };

  const resumeHeldCart = (id: string) => {
    const heldCart = heldCarts.find((cart) => cart.id === id);
    if (!heldCart) return null;
    setLines(heldCart.lines);
    setDiscountState(heldCart.discount);
    setPaymentMethodState(heldCart.paymentMethod);
    setCashReceivedState(heldCart.paymentMethod === "cash" ? heldCart.cashReceived || 0 : 0);
    setCustomerId(heldCart.customerId);
    setPayments(heldCart.payments || []);
    persistHeldCarts(heldCarts.filter((cart) => cart.id !== id));
    return heldCart;
  };

  const cancelHeldCart = (id: string) => {
    persistHeldCarts(heldCarts.filter((cart) => cart.id !== id));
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
    heldCarts,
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
    holdCart,
    resumeHeldCart,
    cancelHeldCart,
  };
}
