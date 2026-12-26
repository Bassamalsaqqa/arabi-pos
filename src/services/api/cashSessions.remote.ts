import type { CardReturnClaim, CardReturnDecision } from "@/types/cardReturns";
import { postDocument, postSaved } from "@/services/documentPost";
import type { TicketIdentity, TicketMatch, TicketReview, CloseCashSessionInput, CreateCashDrawerEventInput, CashDrawerEvent, CashSession, CashSessionReport, CashSessionStats, CustomerPaymentInput, PageResult } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteCashSessionsApi = {
  pendingCardReturns: () => apiRequest<CardReturnClaim[]>("cash-sessions/card-returns", { auth: "merchant", cache: "no-store" }),
  resolveCardReturn: (claimId: string, input: CardReturnDecision) =>
    postDocument<{ resolutionId: string }>(`cash-sessions/card-returns/${encodeURIComponent(claimId)}/resolve`, input),
  inspectTicket: (body: TicketIdentity, cashPayment?: CustomerPaymentInput) => apiRequest<TicketMatch>("cash-sessions/recoveries/inspect", {
    method: "POST", body: { ...body, cashPayment }, auth: "merchant", cache: "no-store",
  }),
  resolveTicket: (body: TicketReview) => postDocument<{ resolutionId: string }>("cash-sessions/recoveries", body),
  current: () => apiRequest<CashSession | null>("cash-sessions/current", { auth: "merchant", cache: "no-store" }),
  list: () => apiRequest<CashSession[]>("cash-sessions", { auth: "merchant" }),
  open: (data: { openingFloat: number; openedByUserId: string; notes?: string }) =>
    postDocument<CashSession>("cash-sessions", { openingFloat: data.openingFloat, notes: data.notes }),
  close: (id: string, { approvalToken, ...body }: CloseCashSessionInput & { approvalToken?: string }) =>
    postDocument<CashSession>(`cash-sessions/${id}/close`, body, approvalToken),
  stats: (id: string) => apiRequest<CashSessionStats | null>(`cash-sessions/${id}/stats`, { auth: "merchant", cache: "no-store" }),
  events: (id: string, manual = false) => apiRequest<CashDrawerEvent[]>(`cash-sessions/${id}/events` + (manual ? "?manual=1" : ""), { auth: "merchant", cache: "no-store" }),
  eventPage: async (id: string, manual: boolean, cursor?: string, signal?: AbortSignal) => {
    const query = new URLSearchParams({ page: "1" });
    if (manual) query.set("manual", "1");
    if (cursor) query.set("cursor", cursor);
    const page = await apiRequest<PageResult<CashDrawerEvent>>(`cash-sessions/${encodeURIComponent(id)}/events?${query}`,
      { auth: "merchant", cache: "no-store", signal });
    // An older API may ignore page=1 and send the entire legacy journal.
    if (!Array.isArray(page?.rows) || page.rows.length > 25 ||
      (page.nextCursor !== null && (typeof page.nextCursor !== "string" || !page.nextCursor || page.nextCursor === cursor))) {
      throw new Error("session/invalid-page");
    }
    return page;
  },
  addEvent: (id: string, { approvalToken, idempotencyKey, ...body }: CreateCashDrawerEventInput) =>
    postSaved<CashDrawerEvent>(`cash-sessions/${id}/events`, body, idempotencyKey, approvalToken),
  report: (id: string) => apiRequest<CashSessionReport>(`cash-sessions/${id}/report`, { auth: "merchant" }),
};
