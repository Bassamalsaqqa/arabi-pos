import type { Expense, ExpensePaymentMethod } from "@/types";
import { cashSessions, expenses } from "./mockData";
import { getCurrentStore, getCurrentStoreId, getCurrentUserId, ok, uid } from "./_utils";
import { storeDay } from "@/utils/storeTime";

function expensePeriod() {
  const sessions = cashSessions.filter(session => session.storeId === getCurrentStoreId());
  const current = sessions.find(s => s.status === "open");
  const closed = sessions.reduce((latest, s) => Math.max(latest, s.closedAt ? Date.parse(s.closedAt) : 0), 0);
  const zone = getCurrentStore()?.settings?.localization.timezone;
  const day = storeDay(zone);
  const today = (e: Expense) => storeDay(zone, e.createdAt) === day;
  const canReverse = (e: Expense) => !e.reversedAt && (e.paymentMethod === "cash"
    ? !!current && current.id === e.cashSessionId : today(e) && Date.parse(e.createdAt) > closed);
  return { today, canReverse };
}

export type CreateExpenseInput = Pick<Expense, "category" | "reference" | "amount" | "note" | "createdByUserId" | "cashSessionId"> & {
  paymentMethod: ExpensePaymentMethod;
};

export const expensesApi = {
  list: (params?: { today?: boolean; includeReversed?: boolean }) => {
    const { today, canReverse } = expensePeriod();
    let arr = expenses.filter((e) => e.storeId === getCurrentStoreId());
    if (!params?.includeReversed) arr = arr.filter(e => !e.reversedAt);
    if (params?.today) arr = arr.filter(today);
    return ok([...arr].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).map((e) => ({ ...e, canReverse: canReverse(e) })));
  },
  pendingCreate: () => null,
  create: (data: CreateExpenseInput, retryKey?: string) => {
    if (retryKey !== undefined) throw new Error("Document changed");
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
      cashSessionId: data.paymentMethod === "cash" ? data.cashSessionId : undefined,
    };
    expenses.unshift(e);
    return ok({ ...e, canReverse: expensePeriod().canReverse(e) });
  },
  remove: (id: string, reason: string) => {
    const e = expenses.find(expense => expense.id === id && expense.storeId === getCurrentStoreId());
    if (!e || !reason.trim()) throw new Error("expense/invalid");
    if (e.reversedAt) {
      if (e.reversedByUserId === getCurrentUserId() && e.reversalReason === reason) return ok({ ok: true });
      throw new Error("expense/reversed");
    }
    if (!expensePeriod().canReverse(e)) throw new Error("expense/closed");
    e.reversedAt = new Date().toISOString();
    e.reversalReason = reason;
    e.reversedByUserId = getCurrentUserId() ?? undefined;
    return ok({ ok: true });
  },
};
