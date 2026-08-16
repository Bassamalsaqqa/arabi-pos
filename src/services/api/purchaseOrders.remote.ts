import type { PurchaseOrder } from "@/types";
import { apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";

export type PurchaseOrderDraftInput = {
  supplierId: string; expectedDate?: string; note?: string;
  items: { productId: string; quantity: number; unitCost: number }[];
};
export type PurchaseReceiptInput = {
  supplierInvoiceNumber?: string; createBill?: boolean; billDueDate?: string; note?: string;
  items: { itemId: string; acceptedQuantity: number; damagedQuantity: number; rejectedQuantity: number; backorderedQuantity: number; unitCost: number }[];
};
export type SupplierReturnInput = { reason: string; items: { itemId: string; quantity: number }[] };

const keys = new Map<string, string>();
function mutationKey(kind: string, id: string, data: object) {
  const fingerprint = JSON.stringify({ kind, id, data });
  const existing = keys.get(fingerprint);
  if (existing) return existing;
  const key = createClientId(); keys.set(fingerprint, key); return key;
}

export const remotePurchaseOrdersApi = {
  list: () => apiRequest<PurchaseOrder[]>("purchase-orders", { auth: "merchant" }),
  create: (data: PurchaseOrderDraftInput) => apiRequest<PurchaseOrder>("purchase-orders", { method: "POST", body: data, auth: "merchant" }),
  update: (id: string, data: PurchaseOrderDraftInput) => apiRequest<PurchaseOrder>(`purchase-orders/${id}`, { method: "PATCH", body: data, auth: "merchant" }),
  send: (id: string) => apiRequest<PurchaseOrder>(`purchase-orders/${id}/send`, { method: "POST", auth: "merchant" }),
  cancel: (id: string) => apiRequest<PurchaseOrder>(`purchase-orders/${id}/cancel`, { method: "POST", auth: "merchant" }),
  receive: (id: string, data: PurchaseReceiptInput) => apiRequest<PurchaseOrder>(`purchase-orders/${id}/receipts`, {
    method: "POST", body: data, auth: "merchant", headers: { "Idempotency-Key": mutationKey("receipt", id, data) },
  }),
  createReturn: (id: string, data: SupplierReturnInput) => apiRequest<PurchaseOrder>(`purchase-orders/${id}/returns`, {
    method: "POST", body: data, auth: "merchant", headers: { "Idempotency-Key": mutationKey("return", id, data) },
  }),
};
