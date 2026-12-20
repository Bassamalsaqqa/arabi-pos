import { postDocument } from "@/services/documentPost";
import type { Supplier, SupplierBill, SupplierBillPayment, SupplierCredit } from "@/types";
import { apiRequest } from "@/services/http";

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
  create: (data: { supplierId: string; supplierName: string; invoiceNumber?: string; totalAmount: number; dueDate?: string; note?: string }) =>
    postDocument<SupplierBill>("supplier-bills", data),
  pay: (billId: string, data: { amount: number; method: SupplierBillPayment["method"]; note?: string; cashSessionId?: string }) =>
    postDocument<SupplierBill>(`supplier-bills/${billId}/payments`, data),
};
