import type { CashDrawerEvent, CashSession, CashSessionReport, CashSessionStats } from "@/types";
import { apiRequest } from "@/services/http";

export interface CloseCashSessionInput {
  closingAmount?: number;
  denominations?: Array<{ value: number; count: number }>;
  varianceReason?: string;
  notes?: string;
}

export interface CreateCashDrawerEventInput {
  type: "pay_in" | "pay_out" | "safe_drop" | "correction";
  amount: number;
  direction?: "in" | "out";
  reasonCode: string;
  reasonNote?: string;
  idempotencyKey: string;
  approvalToken?: string;
}

export const remoteCashSessionsApi = {
  current: () => apiRequest<CashSession | null>("cash-sessions/current", { auth: "merchant" }),
  list: () => apiRequest<CashSession[]>("cash-sessions", { auth: "merchant" }),
  open: (data: { openingFloat: number; openedByUserId: string; notes?: string }) => apiRequest<CashSession>("cash-sessions", {
    method: "POST", body: { openingFloat: data.openingFloat, notes: data.notes }, auth: "merchant",
  }),
  close: (id: string, data: CloseCashSessionInput & { approvalToken?: string }) => apiRequest<CashSession>(`cash-sessions/${id}/close`, {
    method: "POST", body: data, auth: "merchant",
    headers: data.approvalToken ? { "X-Approval-Token": data.approvalToken } : undefined,
  }),
  stats: (id: string) => apiRequest<CashSessionStats | null>(`cash-sessions/${id}/stats`, { auth: "merchant" }),
  events: (id: string) => apiRequest<CashDrawerEvent[]>(`cash-sessions/${id}/events`, { auth: "merchant" }),
  addEvent: (id: string, data: CreateCashDrawerEventInput) => apiRequest<CashDrawerEvent>(`cash-sessions/${id}/events`, {
    method: "POST",
    body: {
      type: data.type, amount: data.amount, direction: data.direction,
      reasonCode: data.reasonCode, reasonNote: data.reasonNote,
    },
    auth: "merchant",
    headers: {
      "Idempotency-Key": data.idempotencyKey,
      ...(data.approvalToken ? { "X-Approval-Token": data.approvalToken } : {}),
    },
  }),
  report: (id: string) => apiRequest<CashSessionReport>(`cash-sessions/${id}/report`, { auth: "merchant" }),
};
