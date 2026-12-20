import type { PageResult, PurchaseBillInput, PurchaseOrder, PurchaseOrderDraftInput, PurchaseOrderSummary, PurchaseReceiptInput, SupplierReturnInput } from "@/types";
import { postDocument } from "@/services/documentPost";
import { apiRequest } from "@/services/http";

const path = (id: string) => "purchase-orders/" + id;
const transition = (id: string, action: string, expectedRevision: number, reason?: string) =>
  apiRequest<PurchaseOrder>(path(id) + "/" + action, { method: "POST", body: { expectedRevision, reason }, auth: "merchant" });

export const remotePurchaseOrdersApi = {
  page: (cursor?: string) => apiRequest<PageResult<PurchaseOrderSummary>>("purchase-orders?summary=1" +
    (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { auth: "merchant" }),
  get: (id: string) => apiRequest<PurchaseOrder>(path(id), { auth: "merchant" }),
  create: (data: PurchaseOrderDraftInput) => postDocument<PurchaseOrder>("purchase-orders", data),
  update: (id: string, data: PurchaseOrderDraftInput) => postDocument<PurchaseOrder>(path(id), data, undefined, "PATCH"),
  send: (id: string, revision: number) => transition(id, "send", revision),
  cancel: (id: string, revision: number, reason?: string) => transition(id, "cancel", revision, reason),
  close: (id: string, revision: number, reason: string) => transition(id, "close", revision, reason),
  bill: (id: string, receiptId: string, data: PurchaseBillInput) =>
    postDocument<PurchaseOrder>(path(id) + "/receipts/" + receiptId + "/bill", data),
  receive: (id: string, data: PurchaseReceiptInput) => postDocument<PurchaseOrder>(path(id) + "/receipts", data),
  createReturn: (id: string, data: SupplierReturnInput) => postDocument<PurchaseOrder>(path(id) + "/returns", data),
};
