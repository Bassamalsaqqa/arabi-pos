import type { CashDrawerEvent, CashSession, CashSessionReport, CashSessionStats } from "@/types";
import { cashSessions, orders, expenses } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

const drawerEvents: CashDrawerEvent[] = [];

const ensureOpeningEvent = (session: CashSession) => {
  if (!drawerEvents.some((event) => event.cashSessionId === session.id && event.type === "opening_float")) {
    drawerEvents.push({
      id: uid("cde"), cashSessionId: session.id, type: "opening_float",
      amount: session.openingFloat, sourceType: "cash_session", sourceId: session.id,
      createdAt: session.openedAt,
    });
  }
};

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
    ensureOpeningEvent(s);
    return ok(s);
  },
  close: (id: string, data: { closingAmount?: number; denominations?: Array<{ value: number; count: number }>; varianceReason?: string; notes?: string; approvalToken?: string }) => {
    const s = cashSessions.find((c) => c.id === id);
    if (!s) return ok(null);
    const sessionOrders = orders.filter((o) => o.cashSessionId === id || (s.status === "open" && new Date(o.createdAt) >= new Date(s.openedAt)));
    const cashSales = sessionOrders.flatMap((o) => o.payments).filter((p) => p.method === "cash").reduce((sum, p) => sum + p.amount, 0);
    const sessionExpenses = expenses.filter((e) => e.cashSessionId === id).reduce((sum, e) => sum + e.amount, 0);
    ensureOpeningEvent(s);
    const manualTotal = drawerEvents.filter((event) => event.cashSessionId === id && ["pay_in", "pay_out", "safe_drop", "correction"].includes(event.type)).reduce((sum, event) => sum + event.amount, 0);
    const expectedCash = s.openingFloat + cashSales - sessionExpenses + manualTotal;
    const closingAmount = data.denominations
      ? data.denominations.reduce((sum, row) => sum + row.value * row.count, 0)
      : data.closingAmount ?? 0;
    s.closedAt = new Date().toISOString();
    s.closingAmount = closingAmount;
    s.expectedCash = expectedCash;
    s.difference = closingAmount - expectedCash;
    s.denominationCounts = data.denominations;
    s.closingMethod = data.denominations ? "denominations" : "amount";
    s.varianceReason = data.varianceReason;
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
    const result: CashSessionStats = {
      orders: sessionOrders.length,
      totalSales, cashSales, cardSales, debtSales,
      expenses: sessionExpenses,
      expectedCash: s.openingFloat + cashSales - sessionExpenses,
      movementCount: drawerEvents.filter((event) => event.cashSessionId === id).length,
      blindClose: false,
    };
    return ok(result);
  },
  events: (id: string) => ok(drawerEvents.filter((event) => event.cashSessionId === id).map((event) => ({ ...event }))),
  addEvent: (id: string, data: {
    type: "pay_in" | "pay_out" | "safe_drop" | "correction";
    amount: number; direction?: "in" | "out"; reasonCode: string; reasonNote?: string;
    idempotencyKey: string; approvalToken?: string;
  }) => {
    const existing = drawerEvents.find((event) => event.sourceId === data.idempotencyKey);
    if (existing) return ok({ ...existing });
    const outgoing = data.type === "pay_out" || data.type === "safe_drop" || (data.type === "correction" && data.direction === "out");
    const event: CashDrawerEvent = {
      id: uid("cde"), cashSessionId: id, type: data.type,
      amount: (outgoing ? -1 : 1) * data.amount, reasonCode: data.reasonCode,
      reasonNote: data.reasonNote, sourceType: "manual", sourceId: data.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    drawerEvents.push(event);
    return ok({ ...event });
  },
  report: async (id: string) => {
    const session = cashSessions.find((candidate) => candidate.id === id);
    if (!session) return null as unknown as CashSessionReport;
    const [stats, events] = await Promise.all([cashSessionsApi.stats(id), cashSessionsApi.events(id)]);
    return { session: { ...session }, stats: stats!, events };
  },
};
