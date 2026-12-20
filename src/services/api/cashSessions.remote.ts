import type { CardReturnClaim, CardReturnDecision } from "@/types/cardReturns";
import { postDocument, postSaved } from "@/services/documentPost";
import type { TicketIdentity, TicketMatch, TicketReview, CloseCashSessionInput, CreateCashDrawerEventInput, CashDrawerEvent, CashSession, CashSessionReport, CashSessionStats } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteCashSessionsApi = {
  pendingCardReturns: () => apiRequest<CardReturnClaim[]>("cash-sessions/card-returns", { auth: "merchant", cache: "no-store" }),
  resolveCardReturn: (claimId: string, input: CardReturnDecision) =>
    postDocument<{ resolutionId: string }>(`cash-sessions/card-returns/${encodeURIComponent(claimId)}/resolve`, input),
  inspectTicket: (body: TicketIdentity) => apiRequest<TicketMatch>("cash-sessions/recoveries/inspect", {
    method: "POST", body, auth: "merchant", cache: "no-store",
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
  addEvent: (id: string, { approvalToken, idempotencyKey, ...body }: CreateCashDrawerEventInput) =>
    postSaved<CashDrawerEvent>(`cash-sessions/${id}/events`, body, idempotencyKey, approvalToken),
  report: (id: string) => apiRequest<CashSessionReport>(`cash-sessions/${id}/report`, { auth: "merchant" }),
};
