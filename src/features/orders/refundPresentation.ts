import type { PaymentMethod, RefundQuote, StoreLocale } from "@/types";

// A return can settle an account without paying the customer that amount.
export const refundDestination: Record<StoreLocale, Record<PaymentMethod, string>> = {
  ar: { cash: "نقداً للزبون", card: "إلى البطاقة", debt: "تخفيض الدَّين", store_credit: "إلى رصيد المتجر" },
  en: { cash: "Cash refund", card: "Card refund", debt: "Debt reduction", store_credit: "Store credit" },
};

export function alternateSources(quote: RefundQuote) {
  if (!quote.alternate) return [];
  return (["cash", "card", "debt", "store_credit"] as const).flatMap(method => {
    const cents = quote.sources[method];
    return cents ? [{ method, amount: cents / 100 }] : [];
  });
}
