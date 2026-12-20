import type { CardDestination, CardReturnClaim } from "@/types/cardReturns";

// Older single-card claims contain only the aggregate. Never collapse a known split.
export function returnDestinations(claim: CardReturnClaim): CardDestination[] | null {
  const { cardDestinations, cardCents, cashCents, payments } = claim;
  if (!Number.isSafeInteger(cardCents) || cardCents <= 0 || !Number.isSafeInteger(cashCents) || cashCents < 0) return null;
  if (payments.some(p => !Number.isSafeInteger(p.amountCents) || p.amountCents < 0)) return null;
  const parts = payments.filter(p => p.method === "card" && p.amountCents > 0);
  if (parts.reduce((sum, p) => sum + p.amountCents, 0) !== cardCents ||
    payments.filter(p => p.method === "cash").reduce((sum, p) => sum + p.amountCents, 0) !== cashCents) return null;
  if (!cardDestinations) return parts.length === 1 ? [{ paymentId: "", amountCents: cardCents }] : null;
  if (cardDestinations.length < parts.length ||
    new Set(cardDestinations.map(d => d.paymentId)).size !== cardDestinations.length ||
    cardDestinations.some(d => !d.paymentId?.trim() || !Number.isSafeInteger(d.amountCents) || d.amountCents <= 0) ||
    cardDestinations.reduce((sum, d) => sum + d.amountCents, 0) !== cardCents) return null;
  return cardDestinations;
}
