import { postDocument } from "@/services/documentPost";
import { pendingDocument } from "@/services/pendingDocument";
import { documentOwner } from "@/services/preferences";
import type { CreateSupplierBillInput } from "./supplierBills";
import type { Supplier, SupplierBill, SupplierBillBalance, SupplierBillPaymentInput, SupplierCredit, SupplierPaymentCorrection } from "@/types";
import { apiRequest } from "@/services/http";
import { readMoney } from "@/utils/numbers";

const payments = pendingDocument<SupplierBillPaymentInput, SupplierBill>({
  path: id => `supplier-bills/${id}/payments`,
  valid: body => Number.isFinite(body.amount) && body.amount > 0 && ["cash", "card", "transfer"].includes(body.method)
    && (body.expectedRemainingAmount === undefined || (body.expectedRemainingAmount > 0
      && readMoney(String(body.expectedRemainingAmount)) === body.expectedRemainingAmount))
    && (body.method !== "cash" || !!body.cashSessionId) && (body.note === undefined || typeof body.note === "string"),
  confirmed: (bill, body, id) => bill.id === id && !!bill.payments?.some(p => p.billId === id && p.amount === body.amount
    && p.method === body.method && (p.cashSessionId ?? undefined) === body.cashSessionId && (p.note ?? undefined) === body.note),
  rejected: error => !!(error.fields?.cashSessionId || error.fields?.amount),
});

const creation = pendingDocument<CreateSupplierBillInput, SupplierBill>({
  path: () => "supplier-bills",
  valid: body => !!documentOwner() && typeof body.supplierId === "string" && !!body.supplierId
    && typeof body.supplierName === "string" && !!body.supplierName && body.totalAmount > 0 && readMoney(String(body.totalAmount)) === body.totalAmount
    && (body.invoiceNumber === undefined || typeof body.invoiceNumber === "string")
    && (body.dueDate === undefined || typeof body.dueDate === "string") && (body.note === undefined || typeof body.note === "string"),
  confirmed: (row, body, store) => !!row.id && row.storeId === store && row.supplierId === body.supplierId && row.totalAmount === body.totalAmount
    && (row.invoiceNumber ?? undefined) === body.invoiceNumber && (row.dueDate ?? undefined) === body.dueDate
    && (row.note ?? undefined) === body.note,
  rejected: error => !!error.fields?.invoiceNumber,
});

export const remoteSupplierBillsApi = {
  listSuppliers: () => apiRequest<Supplier[]>("suppliers", { auth: "merchant" }),
  getSupplier: (id: string) => apiRequest<Supplier | null>(`suppliers/${id}`, { auth: "merchant" }),
  createSupplier: (data: Omit<Supplier, "id" | "storeId">) => postDocument<Supplier>("suppliers", data),
  updateSupplier: (id: string, patch: Partial<Omit<Supplier, "id" | "storeId">>) => apiRequest<Supplier | null>(`suppliers/${id}`, {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  listBillsBySupplier: (supplierId: string) => apiRequest<SupplierBill[]>(`supplier-bills?supplierId=${encodeURIComponent(supplierId)}`, { auth: "merchant" }),
  totals: () => apiRequest<{ outstanding: number; paid: number; credited: number; availableCredit: number; unpaid: number }>("supplier-bills/totals", { auth: "merchant" }),
  credits: () => apiRequest<SupplierCredit[]>("supplier-credits", { auth: "merchant" }),
  applyCredit: (id: string, data: { creditId: string; amount: number }) => postDocument<SupplierBill>('supplier-bills/' + id + '/credits', data),
  list: () => apiRequest<SupplierBill[]>("supplier-bills", { auth: "merchant" }),
  pendingCreate: () => creation.read(documentOwner()?.storeId ?? ""),
  create: (data: CreateSupplierBillInput, retryKey?: string) => creation.post(documentOwner()?.storeId ?? "", data, retryKey),
  getBalance: (id: string, paymentId?: string) => {
    const query = paymentId === undefined ? "" : `?paymentId=${encodeURIComponent(paymentId)}`;
    return apiRequest<SupplierBillBalance>(`supplier-bills/${id}/balance${query}`, { auth: "merchant" });
  },
  reversePayment: (billId: string, paymentId: string, data: SupplierPaymentCorrection) =>
    postDocument<SupplierBill>(`supplier-bills/${billId}/payments/${paymentId}/reverse`, data),
  pendingPayment: payments.read,
  pay: payments.post,
};
