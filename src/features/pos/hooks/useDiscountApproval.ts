import { useEffect, useState } from "react";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { holdBody, orderBody } from "@/services/approvalOperation";
import type { CreateHeldOrderInput } from "@/services/api/heldOrders";
import type { ApprovalGrant, ApprovalOperation, DiscountInput } from "@/types";
import { catalogName } from "@/utils/catalog";
import { cartDiscount, cents } from "../utils/cart";
import { buildPosOrderInput } from "../utils/checkout";
import type { PosCart } from "./usePosCart";

export interface CardApproval {
  allows: (amount: number) => boolean;
  request: (amount: number) => void;
}
type Review = {
  kind: "hold" | "checkout" | "terminal";
  operation: ApprovalOperation;
  summary: string;
};

export function useDiscountApproval(cart: PosCart, cashierId: string, sessionId: string | undefined,
  registerId: string | undefined, limit: number | undefined, draftHold: () => CreateHeldOrderInput) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [review, setReview] = useState<Review>();
  const [approved, setApproved] = useState<{ grant: ApprovalGrant; key: string }>();
  const discount = cartDiscount(cart.lines, cart.orderDiscount);
  const required = limit !== undefined && cents(discount) * 10000 > cents(cart.subtotal) * Math.round(limit * 100);

  useEffect(() => {
    if (!approved) return;
    if (!cart.lines.length) { setApproved(undefined); return; }
    const timer = window.setTimeout(() => setApproved(undefined), Math.max(0, Date.parse(approved.grant.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [approved, cart.lines.length]);

  function sale(amount?: number) {
    const snapshot = cart.snapshot;
    const payments = amount === undefined ? snapshot.payments : [...snapshot.payments, { method: "card" as const, amount }];
    const input = buildPosOrderInput({ ...snapshot, payments }, cashierId, sessionId ?? "");
    const body = orderBody({ ...input, expectedRegisterId: registerId ?? null });
    // Amount charged, method and customer are known before the terminal supplies a reference.
    body.payments = body.payments.map(({ method, amount, customerId }) => ({ method, amount, customerId }));
    if (!cart.enabled.includes("cash")) body.payments = body.payments.filter(p => p.method !== "cash");
    return { path: "orders", body, total: cart.total, discount };
  }
  const matching = (amount?: number) => approved && Date.parse(approved.grant.expiresAt) > Date.now()
    && approved.key === JSON.stringify(sale(amount)) ? approved.grant.token : undefined;

  function request(kind: Review["kind"], amount?: number) {
    const order = kind === "hold" ? undefined : sale(amount);
    const operation = order ?? { path: "held-orders", body: holdBody(draftHold()), total: cart.total, discount };
    const remaining = order && cents(cart.total) - order.body.payments.reduce((sum, part) => sum + cents(part.amount), 0);
    const reason = (d: DiscountInput) => [t(`discount.reason.${d.reasonCode}`), d.reasonNote].filter(Boolean).join(" · ");
    const summary = [
      [t(kind === "hold" ? "pos.holdCart" : "pos.complete"), money(cart.total)].join(" · "),
      [t("pos.discount"), money(discount), cart.orderDiscount && reason(cart.orderDiscount)].filter(Boolean).join(" · "),
      ...cart.lines.filter(line => line.discount).map(line => catalogName(line.product, locale) + " · " + reason(line.discount!)),
      ...order?.body.payments.map(part => t(`receipt.method.${part.method}`) + " · " + money(part.amount)) ?? [],
      remaining && remaining > 0 ? t("pos.stillDue") + " · " + money(remaining / 100) : undefined,
    ].filter(Boolean).join("\n");
    setReview({ kind, operation, summary });
  }
  const cardApproval: CardApproval | undefined = required ? {
    allows: amount => !!matching(amount),
    request: amount => request("terminal", amount),
  } : undefined;
  return {
    review, required, cardApproval, request, close: () => setReview(undefined),
    takeToken: () => {
      const token = matching();
      setApproved(undefined);
      return token;
    },
    approveCard: (grant: ApprovalGrant) => {
      if (review?.kind === "terminal") setApproved({ grant, key: JSON.stringify(review.operation) });
    },
  };
}
