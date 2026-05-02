import type { CashSession } from "@/types";
import { cashSessions, orders, expenses } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const cashSessionsApi = {
  current: () => {
    const s = cashSessions.find((c) => c.storeId === getCurrentStoreId() && c.status === "open");
    return ok<CashSession | null>(s ? { ...s } : null);
  },
  list: () => ok<CashSession[]>(cashSessions.filter((c) => c.storeId === getCurrentStoreId()).map((c) => ({ ...c }))),
  open: (data: { openingFloat: number; openedByUserId: string; notes?: string }) => {
    const s: CashSession = {
      id: uid("cs"),
      storeId: getCurrentStoreId(),
      openedByUserId: data.openedByUserId,
      openedAt: new Date().toISOString(),
      openingFloat: data.openingFloat,
      status: "open",
      notes: data.notes,
    };
    cashSessions.unshift(s);
    return ok(s);
  },
  close: (id: string, data: { closingAmount: number; notes?: string }) => {
    const s = cashSessions.find((c) => c.id === id);
    if (!s) return ok(null);
    const sessionOrders = orders.filter((o) => o.cashSessionId === id || (s.status === "open" && new Date(o.createdAt) >= new Date(s.openedAt)));
    const cashSales = sessionOrders.flatMap((o) => o.payments).filter((p) => p.method === "cash").reduce((sum, p) => sum + p.amount, 0);
    const sessionExpenses = expenses.filter((e) => e.cashSessionId === id).reduce((sum, e) => sum + e.amount, 0);
    const expectedCash = s.openingFloat + cashSales - sessionExpenses;
    s.closedAt = new Date().toISOString();
    s.closingAmount = data.closingAmount;
    s.expectedCash = expectedCash;
    s.difference = data.closingAmount - expectedCash;
    s.status = "closed";
    if (data.notes) s.notes = s.notes ? `${s.notes}\n— ${data.notes}` : data.notes;
    return ok({ ...s });
  },
  /** Aggregate stats for an open session — useful in POS sidebar. */
  stats: (id: string) => {
    const s = cashSessions.find((c) => c.id === id);
    if (!s) return ok(null);
    const sessionOrders = orders.filter((o) => o.cashSessionId === id || new Date(o.createdAt) >= new Date(s.openedAt));
    const totalSales = sessionOrders.reduce((sum, o) => sum + o.total, 0);
    const cashSales = sessionOrders.flatMap((o) => o.payments).filter((p) => p.method === "cash").reduce((sum, p) => sum + p.amount, 0);
    const cardSales = sessionOrders.flatMap((o) => o.payments).filter((p) => p.method === "card").reduce((sum, p) => sum + p.amount, 0);
    const debtSales = sessionOrders.flatMap((o) => o.payments).filter((p) => p.method === "debt").reduce((sum, p) => sum + p.amount, 0);
    const sessionExpenses = expenses.filter((e) => e.cashSessionId === id).reduce((sum, e) => sum + e.amount, 0);
    return ok({
      orders: sessionOrders.length,
      totalSales, cashSales, cardSales, debtSales,
      expenses: sessionExpenses,
      expectedCash: s.openingFloat + cashSales - sessionExpenses,
    });
  },
};
