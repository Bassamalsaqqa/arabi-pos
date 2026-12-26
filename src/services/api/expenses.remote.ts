import { pendingDocument } from "@/services/pendingDocument";
import { documentOwner } from "@/services/preferences";
import { readMoney } from "@/utils/numbers";
import type { Expense } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateExpenseInput } from "./expenses";

const creation = pendingDocument<CreateExpenseInput, Expense>({
  path: () => "expenses",
  valid: body => !!body.createdByUserId && body.createdByUserId === documentOwner()?.userId
    && typeof body.category === "string" && !!body.category.trim() && body.amount > 0 && readMoney(String(body.amount)) === body.amount
    && ["cash", "card", "transfer", "other"].includes(body.paymentMethod)
    && (body.paymentMethod === "cash" ? typeof body.cashSessionId === "string" && !!body.cashSessionId : body.cashSessionId === undefined)
    && (body.reference === undefined || typeof body.reference === "string")
    && (!["card", "transfer"].includes(body.paymentMethod) || !!body.reference?.trim())
    && (body.note === undefined || typeof body.note === "string"),
  confirmed: (row, body, store) => !!row.id && row.storeId === store && row.createdByUserId === body.createdByUserId
    && row.category === body.category && row.amount === body.amount && row.paymentMethod === body.paymentMethod
    && (row.cashSessionId ?? undefined) === body.cashSessionId && (row.reference ?? undefined) === body.reference
    && (row.note ?? undefined) === body.note,
  rejected: error => !!(error.fields?.cashSessionId || error.fields?.register),
});

export const remoteExpensesApi = {
  list: (params?: { today?: boolean; includeReversed?: boolean }) => {
    const query = new URLSearchParams();
    if (params?.today) query.set("today", "1");
    if (params?.includeReversed) query.set("includeReversed", "1");
    return apiRequest<Expense[]>(`expenses?${query}`, { auth: "merchant" });
  },
  pendingCreate: () => creation.read(documentOwner()?.storeId ?? ""),
  create: (input: CreateExpenseInput, retryKey?: string) => creation.post(documentOwner()?.storeId ?? "", input, retryKey),
  remove: (id: string, reason: string) => apiRequest<{ ok: true }>(`expenses/${id}`, {
    method: "DELETE", body: { reason }, auth: "merchant",
  }),
};
