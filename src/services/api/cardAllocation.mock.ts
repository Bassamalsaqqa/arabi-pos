import { cents } from "@/features/pos/utils/cart";
import type { Order, Payment, RefundQuote } from "@/types";
import type { CardDestination } from "@/types/cardReturns";
import { uid } from "./_utils";
import type { CreateRefundInput } from "./orders";

type Source = Pick<CardDestination, "paymentId" | "amountCents"> & { refundPaymentId?: string };
export type MockQuote = RefundQuote & { cardSources?: Source[] };

function inconsistent(): never {
  throw new Error("Check original card payments and returns");
}

// Optional terminal references can repeat. Only the original payment ID identifies a card.
export function allocateCards(sale: Order, history: (Order & { cardSources?: Source[] })[] = [], amount?: number) {
  const cards = sale.payments.filter(p => p.method === "card").sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (cards.length < 2) return;
  const balances = new Map(cards.map(p => [p.id, cents(p.amount)]));
  if (cards.length > 10 || balances.size !== cards.length || cards.some(p => !p.id || !(cents(p.amount) > 0)) ||
    sale.payments.reduce((sum, p) => sum + cents(p.amount), 0) !== cents(sale.total)) inconsistent();

  for (const refund of history) {
    let used = refund.refundSources?.card ?? 0;
    const payouts = refund.payments.filter(p => p.method === "card");
    const unlinked = new Map(payouts.map(p => [p.id, -cents(p.amount)]));
    if ((!refund.refundSources && cents(refund.total)) || unlinked.size !== payouts.length ||
      (!payouts.length && used && refund.payments.some(p => p.method !== "store_credit"))) inconsistent();
    const seen = new Set<string>();
    for (const { paymentId, amountCents, refundPaymentId } of refund.cardSources ?? []) {
      const remaining = balances.get(paymentId);
      if (remaining == null || seen.has(paymentId) || !Number.isSafeInteger(amountCents) ||
        amountCents <= 0 || amountCents > remaining) inconsistent();
      if (payouts.length) {
        if (!refundPaymentId || unlinked.get(refundPaymentId) !== amountCents) inconsistent();
        unlinked.delete(refundPaymentId);
      } else if (refundPaymentId != null) inconsistent();
      seen.add(paymentId);
      balances.set(paymentId, remaining - amountCents);
      used -= amountCents;
    }
    if (used !== 0 || unlinked.size) inconsistent();
  }

  let left = amount ?? [...balances.values()].reduce((sum, n) => sum + n, 0);
  const destinations: CardDestination[] = [];
  for (const card of cards) {
    const amountCents = Math.min(left, balances.get(card.id)!);
    if (amountCents > 0) destinations.push({ paymentId: card.id, amountCents, terminalReference: card.terminalReference });
    left -= amountCents;
  }
  if (left !== 0 || (amount != null && amount < 0)) inconsistent();
  return destinations;
}

export function refundPayments(quote: MockQuote, input: CreateRefundInput) {
  const cardSources = quote.cardSources;
  const payments = quote.payments.flatMap<Payment>(p => {
    if (p.method === "card" && cardSources?.length) {
      return cardSources.map((source, i) => {
        source.refundPaymentId = uid("pay");
        return { id: source.refundPaymentId, method: "card", amount: -source.amountCents / 100,
          terminalReference: input.terminalReturns![i].terminalReference };
      });
    }
    return [{ id: uid("pay"), method: p.method, amount: -p.amountCents / 100,
      ...(p.method === "card" ? { terminalReference: input.terminalReference } : {}),
      ...(["debt", "store_credit"].includes(p.method) ? { customerId: quote.customerId } : {}) }];
  });
  return { payments, cardSources };
}
