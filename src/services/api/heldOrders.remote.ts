import { holdBody } from "@/services/approvalOperation";
import type { HeldOrder, PageResult } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateHeldOrderInput, ReleaseClaimInput } from "./heldOrders";

export const remoteHeldOrdersApi = {
  page: (cursor?: string) => apiRequest<PageResult<HeldOrder>>("held-orders?page=true" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), {
    auth: "merchant", cache: "no-store",
  }),
  claim: (id: string, key: string, expectedRegisterId: string | null) => apiRequest<HeldOrder>("held-orders/" + id + "/claim", {
    method: "POST", auth: "merchant", headers: { "Idempotency-Key": key }, body: { expectedRegisterId },
  }),
  release: (id: string, input: ReleaseClaimInput) => apiRequest<HeldOrder>("held-orders/" + id + "/release", {
    method: "POST", auth: "merchant", body: input,
  }),
  count: () => apiRequest<number>("held-orders?count=1", { auth: "merchant" }),
  list: () => apiRequest<HeldOrder[]>("held-orders", { auth: "merchant" }),
  create: (input: CreateHeldOrderInput) => apiRequest<HeldOrder>("held-orders", {
    method: "POST", body: holdBody(input), auth: "merchant",
    headers: { "Idempotency-Key": input.idempotencyKey, ...(input.approvalToken ? { "X-Approval-Token": input.approvalToken } : {}) },
  }),
  getById: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}`, { auth: "merchant", cache: "no-store" }),
  cancel: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}/cancel`, {
    method: "POST", auth: "merchant",
  }),
};
