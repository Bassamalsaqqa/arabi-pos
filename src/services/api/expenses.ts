import type { Expense, ExpensePaymentMethod } from "@/types";
import { cashSessions, expenses } from "./mockData";
import { getCurrentStoreId, getCurrentUserId, isToday, ok, uid } from "./_utils";

export type CreateExpenseInput = Pick<Expense, "category" | "reference" | "amount" | "note" | "createdByUserId" | "cashSessionId"> & {
  paymentMethod: ExpensePaymentMethod;
};

export const expensesApi = {
  list: (params?: { today?: boolean; includeReversed?: boolean }) => {
    let arr = expenses.filter((e) => e.storeId === getCurrentStoreId());
    if (!params?.includeReversed) arr = arr.filter(e => !e.reversedAt);
    if (params?.today) arr = arr.filter((e) => isToday(e.createdAt));
    return ok([...arr].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).map((e) => ({ ...e })));
  },
  create: (data: CreateExpenseInput) => {
    if (data.paymentMethod === "cash" && !data.cashSessionId) {
      throw new Error("cashSessionId is required for cash expenses");
    }

    if (data.paymentMethod === "cash" && !cashSessions.some(s => s.id === data.cashSessionId && s.storeId === getCurrentStoreId() && s.status === "open"))
      throw new Error("expense/closed");
    if (["card", "transfer"].includes(data.paymentMethod) && !data.reference?.trim()) throw new Error("expense/reference");
    const e: Expense = {
      ...data,
      id: uid("e"),
      storeId: getCurrentStoreId(),
      createdAt: new Date().toISOString(),
      cashSessionId: data.cashSessionId,
    };
    expenses.unshift(e);
    return ok(e);
  },
  remove: (id: string, reason: string) => {
    const e = expenses.find(expense => expense.id === id && expense.storeId === getCurrentStoreId());
    if (!e || !reason.trim()) throw new Error("expense/invalid");
    if (e.paymentMethod === "cash" && !cashSessions.some(s => s.id === e.cashSessionId && s.status === "open")) throw new Error("expense/closed");
    e.reversedAt = new Date().toISOString();
    e.reversalReason = reason;
    e.reversedByUserId = getCurrentUserId() ?? undefined;
    return ok({ ok: true });
  },
};
