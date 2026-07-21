import type { Expense } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateExpenseInput } from "./expenses";

export const remoteExpensesApi = {
  list: (params?: { today?: boolean }) =>
    apiRequest<Expense[]>(`expenses${params?.today ? "?today=true" : ""}`, { auth: "merchant" }),
  create: (input: CreateExpenseInput) => apiRequest<Expense>("expenses", {
    method: "POST", body: input, auth: "merchant",
  }),
  remove: (id: string) => apiRequest<{ ok: true }>(`expenses/${id}`, {
    method: "DELETE", auth: "merchant",
  }),
};
