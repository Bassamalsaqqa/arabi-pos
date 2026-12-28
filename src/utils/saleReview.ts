import type { TenderPart } from "@/services/savedTender";

export function saleReview(parts: TenderPart[], draft?: {
  pendingRemoval?: number;
  uncertainCash?: boolean;
  uncertainCard?: boolean;
}) {
  const cash = draft?.uncertainCash || parts.some(p => p.method === "cash");
  const card = draft?.uncertainCard || parts.some(p => p.method === "card");
  const account = parts.some(p => p.method === "debt" || p.method === "store_credit");
  const attestation = cash && !card ? "drawer.reviewCash" : card && !cash ? "drawer.reviewCard"
    : account && !cash && !card ? "drawer.reviewAccount" : "drawer.reviewRefund";
  return { ...draft, cash, card, account, attestation } as const;
}
