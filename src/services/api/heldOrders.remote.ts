import type { HeldOrder } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateHeldOrderInput } from "./heldOrders";

export const remoteHeldOrdersApi = {
  count: () => apiRequest<number>("held-orders?count=1", { auth: "merchant" }),
  list: () => apiRequest<HeldOrder[]>("held-orders", { auth: "merchant" }),
  create: ({ approvalToken, idempotencyKey, ...body }: CreateHeldOrderInput) => apiRequest<HeldOrder>("held-orders", {
    method: "POST", body, auth: "merchant",
    headers: { "Idempotency-Key": idempotencyKey, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
  }),
  getById: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}`, { auth: "merchant", cache: "no-store" }),
  cancel: (id: string) => apiRequest<HeldOrder>(`held-orders/${id}/cancel`, {
    method: "POST", auth: "merchant",
  }),
};
