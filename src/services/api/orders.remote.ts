import type { Order, RecordReceiptReprintInput, RefundQuote } from "@/types";
import { apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";
import type { CreateOrderInput, CreateRefundInput, VoidOrderInput } from "./orders";

function queryString(params?: { today?: boolean; limit?: number; search?: string }): string {
  const query = new URLSearchParams();
  if (params?.today !== undefined) query.set("today", String(params.today));
  if (params?.limit !== undefined) query.set("limit", String(params.limit));
  if (params?.search) query.set("search", params.search);
  return query.size ? `?${query}` : "";
}

const refundKeys = new Map<string, string>();

function refundKey(input: CreateRefundInput): string {
  const fingerprint = JSON.stringify({ ...input, idempotencyKey: undefined, approvalToken: undefined });
  const existing = refundKeys.get(fingerprint);
  if (existing) return existing;
  const key = input.idempotencyKey ?? createClientId();
  refundKeys.set(fingerprint, key);
  return key;
}

export const remoteOrdersApi = {
  list: (params?: { today?: boolean; limit?: number; search?: string }) =>
    apiRequest<Order[]>(`orders${queryString(params)}`, { auth: "merchant" }),
  getById: (id: string) => apiRequest<Order | null>(`orders/${id}`, { auth: "merchant" }),
  refundedByItem: (id: string) => apiRequest<Record<string, number>>(`orders/${id}/refunded-by-item`, { auth: "merchant" }),
  checkoutResult: (key: string, cashSessionId: string) =>
    apiRequest<Order | null>("orders/checkout-result?" + new URLSearchParams({ cashSessionId }), {
      headers: { "Idempotency-Key": key }, cache: "no-store", auth: "merchant",
    }),
  create: (input: CreateOrderInput) => {
    if (!input.idempotencyKey) throw new Error("Checkout idempotency key is required");
    const { idempotencyKey, approvalToken, cashierId: _cashierId, ...body } = input;
    return apiRequest<Order>("orders", {
      method: "POST", auth: "merchant",
      body: {
        ...body,
        items: input.items.map(({ productId, unitPrice, quantity, modifiers, discount }) => ({
          productId, expectedUnitPrice: unitPrice, quantity, discount,
          modifiers: modifiers.map(({ optionId, groupId, priceDelta }) => ({ optionId, groupId, expectedDelta: priceDelta })),
        })),
      },
      headers: { "Idempotency-Key": idempotencyKey, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
    });
  },
  quoteRefund: (input: CreateRefundInput, signal?: AbortSignal) =>
    apiRequest<RefundQuote>("orders/refunds/quote", { method: "POST", body: input, auth: "merchant", signal }),
  refund: async (input: CreateRefundInput): Promise<Order> => {
    const fingerprint = JSON.stringify({ ...input, idempotencyKey: undefined, approvalToken: undefined });
    const { idempotencyKey: _idempotencyKey, approvalToken, cashierId: _cashierId, ...body } = input;
    const result = await apiRequest<Order>("orders/refunds", {
      method: "POST", body, auth: "merchant",
      headers: { "Idempotency-Key": refundKey(input), ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
    });
    refundKeys.delete(fingerprint);
    return result;
  },
  voidCompleted: ({ orderId, reason, approvalToken }: VoidOrderInput): Promise<Order> => apiRequest<Order>(`orders/${orderId}/void`, {
    method: "POST", body: { reason }, auth: "merchant",
    headers: approvalToken ? { "X-Approval-Token": approvalToken } : undefined,
  }),
  recordReprint: (orderId: string, input: RecordReceiptReprintInput) => apiRequest<{ recorded: true }>(`orders/${orderId}/reprints`, {
    method: "POST", body: input, auth: "merchant",
  }),
};
