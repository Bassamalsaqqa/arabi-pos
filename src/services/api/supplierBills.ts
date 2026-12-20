import type { Supplier, SupplierBill, SupplierBillPayment, SupplierCredit } from "@/types";
import { cashSessions, supplierBills, supplierCredits, suppliers } from "./mockData";
import { minor } from "@/utils/purchases";
import { readMoney } from "@/utils/numbers";
import { getCurrentStoreId, ok, uid } from "./_utils";

function recalc(bill: SupplierBill) {
  bill.paidAmount = bill.payments.reduce((s, p) => s + Math.round(p.amount * 100), 0) / 100;
  bill.remainingAmount = (Math.round(bill.totalAmount * 100) - Math.round(bill.paidAmount * 100) - Math.round((bill.creditedAmount ?? 0) * 100)) / 100;
  bill.status = bill.remainingAmount === 0 ? "paid" : bill.paidAmount > 0 || !!bill.creditedAmount ? "partial" : "unpaid";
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

export const supplierBillsApi = {
  credits: () => ok(structuredClone(available())),
  applyCredit: (id: string, { creditId, amount }: { creditId: string; amount: number }) => {
    const credit = available().find(c => c.id === creditId);
    const bill = supplierBills.find(b => b.storeId === getCurrentStoreId() && b.id === id);
    if (!credit || !bill) throw new Error("credit/invalid");
    apply(credit, bill, amount);
    return ok(structuredClone(bill));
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
        .map((b) => ({ ...b, payments: [...b.payments] })),
    ),
  totals: () => {
    const bills = supplierBills.filter(b => b.storeId === getCurrentStoreId());
    const sum = (read: (bill: SupplierBill) => number) => bills.reduce((n, b) => n + Math.round(read(b) * 100), 0) / 100;
    return ok({ outstanding: sum(b => b.remainingAmount), paid: sum(b => b.paidAmount), credited: sum(b => b.creditedAmount ?? 0),
      availableCredit: available().reduce((n, c) => n + minor(c.available), 0) / 100,
      unpaid: bills.filter(b => b.remainingAmount > 0).length });
  },
  list: () => ok<SupplierBill[]>(supplierBills.filter((b) => b.storeId === getCurrentStoreId()).map((b) => ({ ...b, payments: [...b.payments] }))),
  create: (data: { supplierId: string; supplierName: string; invoiceNumber?: string; totalAmount: number; dueDate?: string; note?: string }) => {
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
  pendingPayment: () => null,
  pay: (
    billId: string,
    data: { amount: number; method: SupplierBillPayment["method"]; note?: string; cashSessionId?: string },
  ) => {
    const b = supplierBills.find((x) => x.id === billId && x.storeId === getCurrentStoreId());
    if (!b) return ok(null);
    if (!readMoney(String(data.amount)) || data.amount > b.remainingAmount) throw new Error("bill/balance");
    if (data.method === "cash" && !cashSessions.some(s => s.id === data.cashSessionId && s.storeId === b.storeId && s.status === "open"))
      throw new Error("bill/drawer");
    const p: SupplierBillPayment = {
      id: uid("sbp"),
      billId,
      amount: data.amount,
      method: data.method,
      note: data.note,
      cashSessionId: data.method === "cash" ? data.cashSessionId : undefined,
      paidAt: new Date().toISOString(),
    };
    b.payments.push(p);
    recalc(b);
    return ok({ ...b, payments: [...b.payments] });
  },
};
