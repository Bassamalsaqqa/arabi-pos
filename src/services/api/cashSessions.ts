import type { CashDrawerEvent, CashDrawerEventType, CashSession, CashSessionReport, CashSessionStats, DrawerAmounts, PaymentMethod } from "@/types";
import { heldByKey } from "./heldOrders";
import { ordersApi } from "./orders";
import type { TicketIdentity, TicketMatch, TicketReview, CloseCashSessionInput, CreateCashDrawerEventInput } from "@/types";
import { users, cashSessions, customerDebts, orders, expenses, supplierBills } from "./mockData";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";

const manual: CashDrawerEvent[] = [];
const closed = new Map<string, CashSessionReport>();
const cents = (n: number) => Math.round(n * 100);
const sum = (values: number[]) => values.reduce((total, value) => total + cents(value), 0) / 100;
const blind = (s: CashSession) => s.status === "open" && !!getCurrentStore()?.settings?.cashControl?.blindClose;
const visible = (s: CashSession) => blind(s) ? { ...s, openingFloat: null, notes: undefined } : { ...s };

const reviews = new Map<string, { state: string; id: string }>();
function drawerReview(id: string, stats: CashSessionStats) {
  const state = JSON.stringify([stats, getCurrentStore()?.settings?.cashControl]);
  const current = reviews.get(id);
  if (current?.state === state) return current.id;
  const review = uid("drawer");
  reviews.set(id, { state, id: review });
  return review;
}

function sessionFor(id: string) {
  const session = cashSessions.find(s => s.id === id && s.storeId === getCurrentStoreId());
  if (!session) throw new Error("session/not-found");
  return session;
}

function report(s: CashSession): CashSessionReport {
  const saved = closed.get(s.id);
  if (saved) return saved;
  const events = manual.filter(event => event.cashSessionId === s.id);
  const add = (type: CashDrawerEventType, sourceId: string, amount: number, createdAt: string, reasonNote?: string) =>
    events.push({ id: type + sourceId, cashSessionId: s.id, type, sourceType: type, sourceId, amount, createdAt, reasonNote });
  add("opening_float", s.id, s.openingFloat ?? 0, s.openedAt);
  const documents = orders.filter(o => o.storeId === s.storeId && o.cashSessionId === s.id && o.status !== "voided");
  const sales = documents.filter(o => !o.refundOfOrderId);
  const returns = documents.filter(o => o.refundOfOrderId);
  for (const o of documents) {
    for (const p of o.payments) if (p.method === "cash") add(o.refundOfOrderId ? "refund" : "sale", p.id, p.amount, o.createdAt);
  }
  for (const d of customerDebts) {
    if (d.storeId === s.storeId && d.cashSessionId === s.id && d.method === "cash")
      add(d.reversalOfId ? "collection_reversal" : "collection", d.id, d.reversalOfId ? -d.amount : d.amount, d.createdAt, d.referenceNumber);
  }
  for (const e of expenses) {
    if (e.storeId !== s.storeId || e.cashSessionId !== s.id || e.paymentMethod !== "cash") continue;
    add("expense", e.id, -e.amount, e.createdAt, e.category);
    if (e.reversedAt) add("expense", "rev" + e.id, e.amount, e.reversedAt, e.reversalReason);
  }
  for (const bill of supplierBills) {
    if (bill.storeId !== s.storeId) continue;
    for (const p of bill.payments) if (p.cashSessionId === s.id && p.method === "cash") add("supplier_payment", p.id, -p.amount, p.paidAt, bill.invoiceNumber);
  }
  const tender = (method: PaymentMethod) => sum(documents.flatMap(o => o.payments).filter(p => p.method === method).map(p => p.amount));
  const amount = (...types: CashDrawerEventType[]) => sum(events.filter(e => types.includes(e.type)).map(e => e.amount));
  const stats: CashSessionStats = {
    blindClose: false, orders: sales.length, refunds: returns.length,
    openingFloat: s.openingFloat ?? 0, grossSales: sum(sales.map(o => o.total)), returns: -sum(returns.map(o => o.total)),
    totalSales: sum(documents.map(o => o.total)), cashSales: tender("cash"), cardSales: tender("card"),
    debtSales: tender("debt"), storeCreditSales: tender("store_credit"), expenses: -amount("expense"),
    supplierPayments: -amount("supplier_payment"), safeDrops: -amount("safe_drop"), corrections: amount("correction"),
    collections: amount("collection", "collection_reversal"), payIns: amount("pay_in"), payOuts: -amount("pay_out"),
    expectedCash: s.expectedCash ?? sum(events.map(e => e.amount)), movementCount: events.length,
  };
  return { session: { ...s }, stats, events: events.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
}

const resolutions = new Map<string, string>();
const resolutionKey = (input: TicketIdentity) => [getCurrentStoreId(), input.cashierId, input.kind, input.key].join("/");
async function inspectTicket(input: TicketIdentity): Promise<TicketMatch> {
  const employee = users.find(u => u.id === input.cashierId && (u.storeIds ?? [u.storeId]).includes(getCurrentStoreId()));
  if (!employee || !["owner", "manager"].includes(getCurrentUser()?.role ?? "")) throw new Error("Access denied");
  if (employee.active) return { status: "active" };
  const sale = input.kind === "sale" ? await ordersApi.checkoutResult(input.key, input.cashSessionId!) : null;
  const held = input.kind === "hold" ? heldByKey(input.key) : null;
  if ((sale && sale.cashierId !== employee.id) || (held && held.heldByUserId !== employee.id)) throw new Error("Ticket mismatch");
  return {
    status: sale ? "posted" : held ? "held" : "unposted", cashier: employee.name,
    number: sale?.receiptNumber ?? held?.ticketLabel, total: sale?.total ?? held?.total,
    resolutionId: resolutions.get(resolutionKey(input)),
  };
}

export const cashSessionsApi = {
  inspectTicket,
  resolveTicket: async (input: TicketReview) => {
    const ticket = await inspectTicket(input);
    if (ticket.status !== input.status || !input.verified || !input.reason.trim()) throw new Error("Check the ticket again");
    const resolutionId = ticket.resolutionId ?? uid("review");
    resolutions.set(resolutionKey(input), resolutionId);
    return { resolutionId };
  },
  current: () => {
    const s = cashSessions.find(c => c.storeId === getCurrentStoreId() && c.status === "open");
    return ok<CashSession | null>(s ? visible(s) : null);
  },
  list: () => ok(cashSessions.filter(c => c.storeId === getCurrentStoreId()).map(visible)),
  open: (data: { openingFloat: number; openedByUserId: string; notes?: string }) => {
    if (cashSessions.some(s => s.storeId === getCurrentStoreId() && s.status === "open")) throw new Error("session/open");
    const s: CashSession = {
      id: uid("cs"), storeId: getCurrentStoreId(), ...data, openedByName: getCurrentUser()?.name,
      openedAt: new Date().toISOString(), status: "open",
    };
    cashSessions.unshift(s);
    return ok(visible(s));
  },
  close: (id: string, data: CloseCashSessionInput & { approvalToken?: string }) => {
    const s = sessionFor(id);
    const count = data.denominations?.length ? sum(data.denominations.map(row => row.value * row.count)) : data.closingAmount;
    if (s.status !== "open" || count === undefined || count < 0 || !Number.isFinite(count)) throw new Error("session/invalid");
    const snapshot = report(s);
    if (data.review !== drawerReview(id, snapshot.stats)) throw new Error("session/changed");
    const expected = snapshot.stats.expectedCash!;
    const difference = (cents(count) - cents(expected)) / 100;
    if (Math.abs(difference) > (getCurrentStore()?.settings?.cashControl?.varianceApprovalThreshold ?? 5) && !data.varianceReason?.trim())
      throw new Error("session/reason");
    Object.assign(s, {
      status: "closed", closedAt: new Date().toISOString(), closedByName: getCurrentUser()?.name,
      closingAmount: count, expectedCash: expected, difference, denominationCounts: data.denominations,
      closingMethod: data.denominations ? "denominations" : "amount", varianceReason: data.varianceReason,
      notes: [s.notes, data.notes].filter(Boolean).join("\n"),
    });
    reviews.delete(id);
    closed.set(id, { ...snapshot, session: { ...s } });
    return ok({ ...s });
  },
  stats: (id: string) => {
    const s = sessionFor(id);
    const { stats } = report(s);
    if (s.status !== "open") return ok<CashSessionStats>(stats);
    const review = drawerReview(id, stats);
    if (!blind(s)) return ok<CashSessionStats>({ ...stats, review });
    const hidden = Object.fromEntries(Object.keys(stats).map(k => [k, null])) as { [K in keyof DrawerAmounts]: null };
    return ok<CashSessionStats>({ ...hidden, blindClose: true, review });
  },
  events: (id: string) => {
    const s = sessionFor(id);
    if (blind(s)) throw new Error("session/blind");
    return ok(report(s).events);
  },
  addEvent: (id: string, data: CreateCashDrawerEventInput) => {
    if (sessionFor(id).status !== "open") throw new Error("session/closed");
    const outgoing = ["pay_out", "safe_drop"].includes(data.type) || (data.type === "correction" && data.direction === "out");
    const event: CashDrawerEvent = {
      id: uid("cde"), cashSessionId: id, type: data.type,
      amount: (outgoing ? -1 : 1) * data.amount, reasonCode: data.reasonCode,
      reasonNote: data.reasonNote, sourceType: "manual", sourceId: uid("source"), createdAt: new Date().toISOString(),
    };
    manual.push(event);
    return ok({ ...event });
  },
  report: (id: string) => {
    const s = sessionFor(id);
    if (blind(s)) throw new Error("session/blind");
    return ok(report(s));
  },
};
