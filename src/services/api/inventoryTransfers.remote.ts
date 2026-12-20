import type { InventoryTransfer, InventoryTransferDraftInput, InventoryTransferReceiptInput, InventoryTransferSummary, PageResult, TransferResolutionInput } from "@/types";
import { apiRequest } from "@/services/http";
import { postDocument } from "@/services/documentPost";

const path = (id: string) => "inventory-transfers/" + id;

export const remoteInventoryTransfersApi = {
  page: (cursor?: string) => apiRequest<PageResult<InventoryTransferSummary>>("inventory-transfers?summary=1" +
    (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { auth: "merchant" }),
  get: (id: string) => apiRequest<InventoryTransfer>(path(id), { auth: "merchant" }),
  create: (data: InventoryTransferDraftInput) => postDocument<InventoryTransfer>("inventory-transfers", data),
  update: (id: string, data: InventoryTransferDraftInput) => postDocument<InventoryTransfer>(path(id), data, undefined, "PATCH"),
  send: (id: string, expectedRevision: number) => apiRequest<InventoryTransfer>(path(id) + "/send", {
    method: "POST", body: { expectedRevision }, auth: "merchant",
  }),
  cancel: (id: string, expectedRevision: number, reason: string) => apiRequest<InventoryTransfer>(path(id) + "/cancel", {
    method: "POST", body: { expectedRevision, reason }, auth: "merchant",
  }),
  receive: (id: string, data: InventoryTransferReceiptInput) => postDocument<InventoryTransfer>(path(id) + "/receipts", data),
  resolve: (id: string, data: TransferResolutionInput) => postDocument<InventoryTransfer>(path(id) + "/resolutions", data),
};
