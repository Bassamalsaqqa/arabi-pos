import type { Supplier, SupplierBill, SupplierBillPayment } from "@/types";
import { apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";

const paymentKeys = new Map<string, string>();

function paymentKey(billId: string, data: object): string {
  const fingerprint = JSON.stringify({ billId, ...data });
  const existing = paymentKeys.get(fingerprint);
  if (existing) return existing;
  const key = createClientId();
  paymentKeys.set(fingerprint, key);
  return key;
}

export const remoteSupplierBillsApi = {
  listSuppliers: () => apiRequest<Supplier[]>("suppliers", { auth: "merchant" }),
  getSupplier: (id: string) => apiRequest<Supplier | null>(`suppliers/${id}`, { auth: "merchant" }),
  createSupplier: (data: Omit<Supplier, "id" | "storeId">) => apiRequest<Supplier>("suppliers", {
    method: "POST", body: data, auth: "merchant",
  }),
  updateSupplier: (id: string, patch: Partial<Omit<Supplier, "id" | "storeId">>) => apiRequest<Supplier | null>(`suppliers/${id}`, {
    method: "PATCH", body: patch, auth: "merchant",
  }),
  listBillsBySupplier: (supplierId: string) => apiRequest<SupplierBill[]>(`supplier-bills?supplierId=${encodeURIComponent(supplierId)}`, { auth: "merchant" }),
  list: () => apiRequest<SupplierBill[]>("supplier-bills", { auth: "merchant" }),
  create: (data: { supplierId: string; supplierName: string; invoiceNumber?: string; totalAmount: number; dueDate?: string; note?: string }) =>
    apiRequest<SupplierBill>("supplier-bills", { method: "POST", body: data, auth: "merchant" }),
  pay: async (billId: string, data: { amount: number; method: SupplierBillPayment["method"]; note?: string; cashSessionId?: string }) => {
    const fingerprint = JSON.stringify({ billId, ...data });
    const result = await apiRequest<SupplierBill | null>(`supplier-bills/${billId}/payments`, {
      method: "POST", body: data, auth: "merchant", headers: { "Idempotency-Key": paymentKey(billId, data) },
    });
    paymentKeys.delete(fingerprint);
    return result;
  },
};
