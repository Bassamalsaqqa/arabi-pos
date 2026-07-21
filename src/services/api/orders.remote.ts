import type { Order } from "@/types";
import { apiRequest } from "@/services/http";
import type { CreateOrderInput, CreateRefundInput, VoidOrderInput } from "./orders";

function queryString(params?: { today?: boolean; limit?: number; search?: string }): string {
  const query = new URLSearchParams();
  if (params?.today !== undefined) query.set("today", String(params.today));
  if (params?.limit !== undefined) query.set("limit", String(params.limit));
  if (params?.search) query.set("search", params.search);
  return query.size ? `?${query}` : "";
}

function phaseFourUnavailable(operation: string): Error {
  return new Error(`${operation} requires the Phase 4 reversal API`);
}

export const remoteOrdersApi = {
  list: (params?: { today?: boolean; limit?: number; search?: string }) =>
    apiRequest<Order[]>(`orders${queryString(params)}`, { auth: "merchant" }),
  getById: (id: string) => apiRequest<Order | null>(`orders/${id}`, { auth: "merchant" }),
  refundedByItem: (id: string) => apiRequest<Record<string, number>>(`orders/${id}/refunded-by-item`, { auth: "merchant" }),
  create: (input: CreateOrderInput) => {
    if (!input.idempotencyKey) throw new Error("Checkout idempotency key is required");
    const { idempotencyKey, ...body } = input;
    return apiRequest<Order>("orders", {
      method: "POST", body, auth: "merchant", headers: { "Idempotency-Key": idempotencyKey },
    });
  },
  refund: (_input: CreateRefundInput): Promise<Order> => Promise.reject(phaseFourUnavailable("Refund")),
  voidCompleted: (_input: VoidOrderInput): Promise<Order> => Promise.reject(phaseFourUnavailable("Void")),
};
