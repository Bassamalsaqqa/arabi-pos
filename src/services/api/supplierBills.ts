import type { Supplier, SupplierBill, SupplierBillPayment } from "@/types";
import { supplierBills, suppliers } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

function recalc(bill: SupplierBill) {
  bill.paidAmount = bill.payments.reduce((s, p) => s + p.amount, 0);
  bill.remainingAmount = Math.max(0, bill.totalAmount - bill.paidAmount);
  bill.status = bill.remainingAmount === 0 ? "paid" : bill.paidAmount > 0 ? "partial" : "unpaid";
}

export const supplierBillsApi = {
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
    const s = suppliers.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
    return ok(s ? { ...s } : null);
  },
  listBillsBySupplier: (supplierId: string) =>
    ok<SupplierBill[]>(
      supplierBills
        .filter((b) => b.storeId === getCurrentStoreId() && b.supplierId === supplierId)
        .map((b) => ({ ...b, payments: [...b.payments] })),
    ),
  list: () => ok<SupplierBill[]>(supplierBills.filter((b) => b.storeId === getCurrentStoreId()).map((b) => ({ ...b, payments: [...b.payments] }))),
  create: (data: { supplierId: string; supplierName: string; invoiceNumber?: string; totalAmount: number; dueDate?: string; note?: string }) => {
    const b: SupplierBill = {
      id: uid("sb"), storeId: getCurrentStoreId(),
      supplierId: data.supplierId, supplierName: data.supplierName,
      invoiceNumber: data.invoiceNumber, totalAmount: data.totalAmount,
      paidAmount: 0, remainingAmount: data.totalAmount,
      dueDate: data.dueDate, createdAt: new Date().toISOString(),
      status: "unpaid", payments: [], note: data.note,
    };
    supplierBills.unshift(b);
    return ok(b);
  },
  pay: (
    billId: string,
    data: { amount: number; method: SupplierBillPayment["method"]; note?: string; cashSessionId?: string },
  ) => {
    const b = supplierBills.find((x) => x.id === billId);
    if (!b) return ok(null);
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
