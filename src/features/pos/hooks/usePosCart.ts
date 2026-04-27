import { useMemo, useState } from "react";
import type { OrderItemModifier, PaymentMethod, Product } from "@/types";
import {
  addProductLine,
  canCompleteCart,
  cartSubtotal,
  cartTotal,
  removeCartLine,
  updateLineQuantity,
} from "../utils/cart";
import type { CartLine, HeldCart, PosCartSnapshot } from "../types";

const HELD_CARTS_KEY = "pos.heldCarts";

function readHeldCarts(): HeldCart[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(HELD_CARTS_KEY);
    return raw ? (JSON.parse(raw) as HeldCart[]) : [];
  } catch {
    return [];
  }
}

function writeHeldCarts(carts: HeldCart[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(HELD_CARTS_KEY, JSON.stringify(carts));
}

export function usePosCart(hasOpenSession: boolean) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discount, setDiscountState] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>(readHeldCarts);

  const snapshot: PosCartSnapshot = useMemo(
    () => ({ lines, discount, paymentMethod, customerId }),
    [lines, discount, paymentMethod, customerId],
  );
  const subtotal = useMemo(() => cartSubtotal(lines), [lines]);
  const total = useMemo(() => cartTotal(lines, discount), [lines, discount]);
  const canComplete = canCompleteCart(snapshot, hasOpenSession);

  const persistHeldCarts = (next: HeldCart[]) => {
    setHeldCarts(next);
    writeHeldCarts(next);
  };

  const resetCart = () => {
    setLines([]);
    setDiscountState(0);
    setPaymentMethod("cash");
    setCustomerId(undefined);
  };

  const setDiscount = (value: number) => setDiscountState(Math.max(0, value || 0));
  const addProduct = (product: Product, modifiers: OrderItemModifier[] = []) => setLines((prev) => addProductLine(prev, product, modifiers));
  const updateQuantity = (key: string, delta: number) => setLines((prev) => updateLineQuantity(prev, key, delta));
  const removeLine = (key: string) => setLines((prev) => removeCartLine(prev, key));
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
    setPaymentMethod(heldCart.paymentMethod);
    setCustomerId(heldCart.customerId);
    persistHeldCarts(heldCarts.filter((cart) => cart.id !== id));
    return heldCart;
  };

  return {
    lines,
    discount,
    paymentMethod,
    customerId,
    heldCarts,
    subtotal,
    total,
    canComplete,
    snapshot,
    addProduct,
    updateQuantity,
    removeLine,
    clearCart,
    voidCart,
    setDiscount,
    setPaymentMethod,
    setCustomerId,
    holdCart,
    resumeHeldCart,
  };
}
