import type { InventoryTransfer } from "@/types";
import { apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";

export type InventoryTransferDraftInput = {
  destinationStoreId: string;
  note?: string;
  items: Array<{ productId: string; quantity: number }>;
};

export type InventoryTransferReceiptInput = {
  note?: string;
  items: Array<{ itemId: string; quantity: number }>;
};

const receiptKeys = new Map<string, string>();
function receiptKey(id: string, data: InventoryTransferReceiptInput) {
  const fingerprint = JSON.stringify({ id, data });
  const existing = receiptKeys.get(fingerprint);
  if (existing) return existing;
  const key = createClientId();
  receiptKeys.set(fingerprint, key);
  return key;
}

export const remoteInventoryTransfersApi = {
  list: () => apiRequest<InventoryTransfer[]>("inventory-transfers", { auth: "merchant" }),
  create: (data: InventoryTransferDraftInput) =>
    apiRequest<InventoryTransfer>("inventory-transfers", { method: "POST", body: data, auth: "merchant" }),
  update: (id: string, data: InventoryTransferDraftInput) =>
    apiRequest<InventoryTransfer>(`inventory-transfers/${id}`, { method: "PATCH", body: data, auth: "merchant" }),
  send: (id: string) =>
    apiRequest<InventoryTransfer>(`inventory-transfers/${id}/send`, { method: "POST", auth: "merchant" }),
  cancel: (id: string) =>
    apiRequest<InventoryTransfer>(`inventory-transfers/${id}/cancel`, { method: "POST", auth: "merchant" }),
  receive: (id: string, data: InventoryTransferReceiptInput) =>
    apiRequest<InventoryTransfer>(`inventory-transfers/${id}/receipts`, {
      method: "POST",
      body: data,
      auth: "merchant",
      headers: { "Idempotency-Key": receiptKey(id, data) },
    }),
};
