import type { Supplier, SupplierBill, SupplierBillBalance, SupplierBillPayment, SupplierBillPaymentInput, SupplierCredit, SupplierPaymentCorrection } from "@/types";
import { cashSessions, supplierBills, supplierCredits, suppliers } from "./mockData";
import { minor } from "@/utils/purchases";
import { readMoney } from "@/utils/numbers";
import { storeDay } from "@/utils/storeTime";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";

function recalc(bill: SupplierBill) {
  bill.paidAmount = bill.payments.reduce((s, p) => s + Math.round(p.amount * 100), 0) / 100;
  bill.remainingAmount = (Math.round(bill.totalAmount * 100) - Math.round(bill.paidAmount * 100) - Math.round((bill.creditedAmount ?? 0) * 100)) / 100;
  bill.status = bill.remainingAmount === 0 ? "paid" : bill.paidAmount > 0 || !!bill.creditedAmount ? "partial" : "unpaid";
}

// This snapshot belongs to the original mock row, never to the public payment payload.
const closesAtPosting = new WeakMap<SupplierBillPayment, number>();

function period(storeId: string) {
  const sessions = cashSessions.filter(s => s.storeId === storeId);
  const closed = sessions.filter(s => s.status === "closed");
  const zone = getCurrentStore()?.settings?.localization.timezone;
  const today = storeDay(zone);
  const open = (p: SupplierBillPayment) => {
    const at = Date.parse(p.paidAt);
    if (!Number.isFinite(at) || at > Date.now()) return false;
    // Mock cash movements are derived from cash payments linked to the session.
    if (p.method === "cash") return sessions.some(s => s.id === p.cashSessionId && s.status === "open" && Date.parse(s.openedAt) <= at);
    if (p.cashSessionId || !["card", "transfer"].includes(p.method) || storeDay(zone, p.paidAt) !== today) return false;
    const count = closesAtPosting.get(p);
    return count == null ? closed.every(s => !!s.closedAt && Date.parse(s.closedAt) < at) : count === closed.length;
  };
  return { open, count: closed.length };
}

function eligibility(bill: SupplierBill) {
  const user = getCurrentUser();
  const role = user?.rolesByStore?.[bill.storeId] ?? user?.role;
  const authorized = user?.active && (user.storeIds?.length ? user.storeIds.includes(bill.storeId) : user.storeId === bill.storeId)
    && (role === "owner" || role === "manager");
  const paid = bill.payments.reduce((n, p) => n + minor(p.amount), 0);
  const credited = minor(bill.creditedAmount ?? 0);
  const due = minor(bill.remainingAmount);
  const originals = new Map(bill.payments.filter(p => !p.reversalOfId).map(p => [p.id, p]));
  const corrected = new Set<string>();
  const validHistory = bill.payments.every(p => {
    if (p.billId !== bill.id || !readMoney(String(p.amount), true)) return false;
    if (!p.reversalOfId) return p.amount > 0;
    const original = originals.get(p.reversalOfId);
    if (!original || corrected.has(original.id) || p.amount !== -original.amount || p.method !== original.method
      || p.cashSessionId !== original.cashSessionId) return false;
    corrected.add(original.id);
    return true;
  });
  const consistent = validHistory && paid === minor(bill.paidAmount) && due >= 0 && credited >= 0 && paid + credited + due === minor(bill.totalAmount)
    && bill.status === (due === 0 ? "paid" : paid + credited > 0 ? "partial" : "unpaid");
  const eligible = (p: SupplierBillPayment) => !!authorized && !bill.needsReview && consistent && p.billId === bill.id
    && p.amount > 0 && minor(p.amount) <= paid && !p.reversalOfId && !corrected.has(p.id);
  return { eligible, open: period(bill.storeId).open };
}

function payload(bill: SupplierBill): SupplierBill {
  const { eligible, open } = eligibility(bill);
  return { ...bill, payments: bill.payments.map(p => ({ ...p, canReverse: eligible(p) && open(p) })) };
}

function available() {
  return supplierCredits.filter(c => c.storeId === getCurrentStoreId() && c.available > 0);
}

function apply(credit: SupplierCredit, bill: SupplierBill, amount: number) {
  if (bill.supplierId !== credit.supplierId || !readMoney(String(amount)) || amount > Math.min(credit.available, bill.remainingAmount)) {
    throw new Error("credit/balance");
  }
  const source = supplierBills.find(b => b.storeId === bill.storeId && b.id === credit.sourceBillId);
  (bill.credits ??= []).push({ id: uid("ap"), creditId: credit.id, createdAt: new Date().toISOString(),
    returnId: credit.returnId, invoiceNumber: credit.invoiceNumber, amount, purchaseOrderId: source?.purchaseOrderId });
  credit.available = (minor(credit.available) - minor(amount)) / 100;
  bill.creditedAmount = (minor(bill.creditedAmount ?? 0) + minor(amount)) / 100;
  recalc(bill);
}

export function creditReturn(bill: SupplierBill, returnId: string, amount: number) {
  const credit = { id: uid("cr"), supplierId: bill.supplierId, storeId: bill.storeId, sourceBillId: bill.id, returnId,
    amount, available: amount, invoiceNumber: bill.invoiceNumber, createdAt: new Date().toISOString() };
  if (bill.remainingAmount) apply(credit, bill, Math.min(amount, bill.remainingAmount));
  supplierCredits.unshift(credit);
}

export type CreateSupplierBillInput = Pick<SupplierBill, "supplierId" | "supplierName" | "invoiceNumber" | "totalAmount" | "dueDate" | "note">;

export const supplierBillsApi = {
  credits: () => ok(structuredClone(available())),
  applyCredit: (id: string, { creditId, amount }: { creditId: string; amount: number }) => {
    const credit = available().find(c => c.id === creditId);
    const bill = supplierBills.find(b => b.storeId === getCurrentStoreId() && b.id === id);
    if (!credit || !bill) throw new Error("credit/invalid");
    apply(credit, bill, amount);
    return ok(structuredClone(payload(bill)));
  },
  listSuppliers: () => ok<Supplier[]>(suppliers.filter((s) => s.storeId === getCurrentStoreId()).map((s) => ({ ...s }))),
  getSupplier: (id: string) => {
    const s = suppliers.find((x) => x.id === id && x.storeId === getCurrentStoreId());
    return ok<Supplier | null>(s ? { ...s } : null);
  },
  createSupplier: (data: Omit<Supplier, "id" | "storeId">) => {
    const s: Supplier = { ...data, id: uid("sp"), storeId: getCurrentStoreId() };
    suppliers.push(s);
    return ok(s);
  },
  updateSupplier: (id: string, patch: Partial<Omit<Supplier, "id" | "storeId">>) => {
    const s = suppliers.find((x) => x.id === id && x.storeId === getCurrentStoreId());
    if (s) Object.assign(s, patch);
    return ok(s ? { ...s } : null);
  },
  listBillsBySupplier: (supplierId: string) =>
    ok<SupplierBill[]>(
      supplierBills
        .filter((b) => b.storeId === getCurrentStoreId() && b.supplierId === supplierId)
        .map(payload),
    ),
  totals: () => {
    const bills = supplierBills.filter(b => b.storeId === getCurrentStoreId());
    const sum = (read: (bill: SupplierBill) => number) => bills.reduce((n, b) => n + Math.round(read(b) * 100), 0) / 100;
    return ok({ outstanding: sum(b => b.remainingAmount), paid: sum(b => b.paidAmount), credited: sum(b => b.creditedAmount ?? 0),
      availableCredit: available().reduce((n, c) => n + minor(c.available), 0) / 100,
      unpaid: bills.filter(b => b.remainingAmount > 0).length });
  },
  list: () => ok<SupplierBill[]>(supplierBills.filter((b) => b.storeId === getCurrentStoreId()).map(payload)),
  pendingCreate: () => null,
  create: (data: CreateSupplierBillInput, retryKey?: string) => {
    if (retryKey !== undefined) throw new Error("Document changed");
    const supplier = suppliers.find(s => s.storeId === getCurrentStoreId() && s.id === data.supplierId);
    if (!supplier || !readMoney(String(data.totalAmount)) || (data.invoiceNumber && supplierBills.some(b => b.storeId === getCurrentStoreId() &&
      b.supplierId === supplier.id && b.invoiceNumber === data.invoiceNumber))) throw new Error("bill/invalid");
    const b: SupplierBill = {
      id: uid("sb"), storeId: getCurrentStoreId(),
      supplierId: data.supplierId, supplierName: supplier.name,
      invoiceNumber: data.invoiceNumber, totalAmount: data.totalAmount,
      paidAmount: 0, remainingAmount: data.totalAmount,
      dueDate: data.dueDate, createdAt: new Date().toISOString(),
      status: "unpaid", payments: [], note: data.note,
    };
    supplierBills.unshift(b);
    return ok(b);
  },
  getBalance: (id: string, paymentId?: string) => {
    const bill = supplierBills.find(b => b.storeId === getCurrentStoreId() && b.id === id);
    if (!bill) throw new Error("bill/invalid");
    const { supplierId, creditedAmount, remainingAmount, status, needsReview } = bill;
    const balance: SupplierBillBalance = { id, supplierId, creditedAmount: creditedAmount ?? 0, remainingAmount, status, needsReview: !!needsReview };
    if (paymentId !== undefined) {
      const payment = bill.payments.find(p => p.id === paymentId);
      const { eligible, open } = eligibility(bill);
      balance.canReverse = !!payment && eligible(payment) && open(payment);
    }
    return ok(balance);
  },
  reversePayment: (billId: string, paymentId: string, data: SupplierPaymentCorrection) => {
    const bill = supplierBills.find(b => b.storeId === getCurrentStoreId() && b.id === billId);
    const original = bill?.payments.find(p => p.id === paymentId);
    const reason = data.reason?.trim();
    const actor = getCurrentUser();
    if (!bill || !original || !actor || !reason || reason.length > 500 || data.confirmedUnpaid !== true) throw new Error("bill/ineligible");
    const { eligible, open } = eligibility(bill);
    if (!eligible(original)) throw new Error("bill/ineligible");
    if (!open(original)) throw new Error("bill/period");
    if (data.expectedRemainingAmount !== bill.remainingAmount) throw new Error("bill/balance");
    bill.payments.push({
      id: uid("sbp"), billId, createdByUserId: actor.id, reversalOfId: original.id, amount: -original.amount,
      method: original.method, cashSessionId: original.cashSessionId, paidAt: new Date().toISOString(), note: reason,
    });
    recalc(bill);
    return ok(payload(bill));
  },
  pendingPayment: () => null,
  pay: (billId: string, data: SupplierBillPaymentInput) => {
    const b = supplierBills.find((x) => x.id === billId && x.storeId === getCurrentStoreId());
    if (!b) return ok(null);
    if (!readMoney(String(data.amount)) || data.amount > b.remainingAmount ||
      (data.expectedRemainingAmount !== undefined && data.expectedRemainingAmount !== b.remainingAmount)) throw new Error("bill/balance");
    if (data.method === "cash" && !cashSessions.some(s => s.id === data.cashSessionId && s.storeId === b.storeId && s.status === "open"))
      throw new Error("bill/drawer");
    const p: SupplierBillPayment = {
      id: uid("sbp"),
      createdByUserId: getCurrentUser()?.id,
      billId,
      amount: data.amount,
      method: data.method,
      note: data.note,
      cashSessionId: data.method === "cash" ? data.cashSessionId : undefined,
      paidAt: new Date().toISOString(),
    };
    if (p.method !== "cash") closesAtPosting.set(p, period(b.storeId).count);
    b.payments.push(p);
    recalc(b);
    return ok(payload(b));
  },
};
