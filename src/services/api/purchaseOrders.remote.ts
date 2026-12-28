import type { PageResult, PurchaseBillInput, PurchaseOrder, PurchaseOrderDraftInput, PurchaseOrderSummary } from "@/types";
import { postDocument } from "@/services/documentPost";
import { apiRequest } from "@/services/http";
import { deliveries, returns } from "./purchasePosting.remote";

const path = (id: string) => "purchase-orders/" + id;
const transition = (id: string, action: string, expectedRevision: number, reason?: string, reviewedItemIds?: string[]) =>
  apiRequest<PurchaseOrder>(path(id) + "/" + action, { method: "POST", body: { expectedRevision, reason, reviewedItemIds }, auth: "merchant" });

// The acknowledgement belongs to this POST only, never to cached purchase history.
function orderOnly({ posting, ...order }: PurchaseOrder & { posting?: unknown }): PurchaseOrder {
  return order;
}

export const remotePurchaseOrdersApi = {
  page: (cursor?: string) => apiRequest<PageResult<PurchaseOrderSummary>>("purchase-orders?summary=1" +
    (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { auth: "merchant" }),
  get: (id: string) => apiRequest<PurchaseOrder>(path(id), { auth: "merchant" }),
  create: (data: PurchaseOrderDraftInput) => postDocument<PurchaseOrder>("purchase-orders", data),
  update: (id: string, data: PurchaseOrderDraftInput) => postDocument<PurchaseOrder>(path(id), data, undefined, "PATCH"),
  send: (id: string, revision: number, reviewedItemIds?: string[]) => transition(id, "send", revision, undefined, reviewedItemIds),
  cancel: (id: string, revision: number, reason?: string) => transition(id, "cancel", revision, reason),
  close: (id: string, revision: number, reason: string) => transition(id, "close", revision, reason),
  bill: (id: string, receiptId: string, data: PurchaseBillInput) =>
    postDocument<PurchaseOrder>(path(id) + "/receipts/" + receiptId + "/bill", data),
  pendingReceipt: deliveries.read,
  pendingReturn: returns.read,
  receive: (...args: Parameters<typeof deliveries.post>) => deliveries.post(...args).then(orderOnly),
  createReturn: (...args: Parameters<typeof returns.post>) => returns.post(...args).then(orderOnly),
};
