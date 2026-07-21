import type { CashSession } from "@/types";
import { apiRequest } from "@/services/http";

interface CashSessionStats {
  orders: number;
  totalSales: number;
  cashSales: number;
  cardSales: number;
  debtSales: number;
  expenses: number;
  expectedCash: number;
}

export const remoteCashSessionsApi = {
  current: () => apiRequest<CashSession | null>("cash-sessions/current", { auth: "merchant" }),
  list: () => apiRequest<CashSession[]>("cash-sessions", { auth: "merchant" }),
  open: (data: { openingFloat: number; openedByUserId: string; notes?: string }) => apiRequest<CashSession>("cash-sessions", {
    method: "POST", body: { openingFloat: data.openingFloat, notes: data.notes }, auth: "merchant",
  }),
  close: (id: string, data: { closingAmount: number; notes?: string }) => apiRequest<CashSession>(`cash-sessions/${id}/close`, {
    method: "POST", body: data, auth: "merchant",
  }),
  stats: (id: string) => apiRequest<CashSessionStats | null>(`cash-sessions/${id}/stats`, { auth: "merchant" }),
};
