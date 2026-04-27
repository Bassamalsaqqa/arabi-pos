import type { Expense } from "@/types";
import { expenses, cashSessions } from "./mockData";
import { getCurrentStoreId, isToday, ok, uid } from "./_utils";

export const expensesApi = {
  list: (params?: { today?: boolean }) => {
    let arr = expenses.filter((e) => e.storeId === getCurrentStoreId());
    if (params?.today) arr = arr.filter((e) => isToday(e.createdAt));
    return ok([...arr].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).map((e) => ({ ...e })));
  },
  create: (data: Omit<Expense, "id" | "storeId" | "createdAt" | "cashSessionId"> & { cashSessionId?: string }) => {
    const openSession = cashSessions.find((c) => c.storeId === getCurrentStoreId() && c.status === "open");
    const e: Expense = {
      ...data,
      id: uid("e"),
      storeId: getCurrentStoreId(),
      createdAt: new Date().toISOString(),
      cashSessionId: data.cashSessionId ?? openSession?.id,
    };
    expenses.unshift(e);
    return ok(e);
  },
  remove: (id: string) => {
    const i = expenses.findIndex((e) => e.id === id);
    if (i >= 0) expenses.splice(i, 1);
    return ok({ ok: true });
  },
};
