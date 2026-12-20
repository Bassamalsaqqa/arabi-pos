import { postDocument } from "@/services/documentPost";
import type { Expense } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateExpenseInput } from "./expenses";

export const remoteExpensesApi = {
  list: (params?: { today?: boolean; includeReversed?: boolean }) => {
    const query = new URLSearchParams();
    if (params?.today) query.set("today", "1");
    if (params?.includeReversed) query.set("includeReversed", "1");
    return apiRequest<Expense[]>(`expenses?${query}`, { auth: "merchant" });
  },
  create: (input: CreateExpenseInput) => postDocument<Expense>("expenses", input),
  remove: (id: string, reason: string) => apiRequest<{ ok: true }>(`expenses/${id}`, {
    method: "DELETE", body: { reason }, auth: "merchant",
  }),
};
