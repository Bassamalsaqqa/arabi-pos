import type { PageResult, PurchaseBillInput, PurchaseOrder, PurchaseOrderDraftInput, PurchaseOrderSummary } from "@/types";
import { postDocument, postSaved } from "@/services/documentPost";
import { authTokens } from "@/services/authTokens";
import { documentOwner, documentScope } from "@/services/preferences";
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
  async create(data: PurchaseOrderDraftInput, key?: string) {
    if (!key) return postDocument<PurchaseOrder>("purchase-orders", data);
    // A durable direct count keeps its own key across tab closure. A late
    // reply must never open the resulting order under a different login.
    const scope = documentScope();
    const login = authTokens.get("merchant");
    const result = await postSaved<PurchaseOrder>("purchase-orders", data, key);
    if (scope !== documentScope() || login !== authTokens.get("merchant") || result.storeId !== documentOwner()?.storeId) {
      throw new Error("Session changed");
    }
    return result;
  },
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
