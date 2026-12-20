import type { CardReturnClaim } from "@/types/cardReturns";
import { orderBody, refundBody } from "@/services/approvalOperation";
import type { Order, ReceiptFilters, ReceiptPage, RecordReceiptReprintInput, RefundQuote } from "@/types";
import { apiRequest } from "@/services/http";
import { postSaved } from "@/services/documentPost";
import type { ReportCsvExport } from "./reports";
import type { CreateOrderInput, CreateRefundInput, VoidOrderInput } from "./orders";

function queryString(params: ReceiptFilters & { page?: boolean; cursor?: string; download?: boolean } = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return query.size ? "?" + query : "";
}

export const remoteOrdersApi = {
  list: (params?: ReceiptFilters) =>
    apiRequest<Order[]>("orders" + queryString(params), { auth: "merchant" }),
  page: (filters: ReceiptFilters, cursor?: string, signal?: AbortSignal) =>
    apiRequest<ReceiptPage>("orders" + queryString({ ...filters, cursor, page: true }), { auth: "merchant", signal }),
  csv: (filters: ReceiptFilters) => apiRequest<ReportCsvExport>("orders.csv" + queryString({ ...filters, download: true }),
    { auth: "merchant", csv: true }),
  getById: (id: string, forVoid = false) => apiRequest<Order | null>("orders/" + id + (forVoid ? "?forVoid=1" : ""), { auth: "merchant", cache: "no-store" }),
  refundedByItem: (id: string) => apiRequest<Record<string, number>>(`orders/${id}/refunded-by-item`, { auth: "merchant" }),
  checkoutResult: (key: string, cashSessionId: string) =>
    apiRequest<Order | null>("orders/checkout-result?" + new URLSearchParams({ cashSessionId }), {
      headers: { "Idempotency-Key": key }, cache: "no-store", auth: "merchant",
    }),
  create: (input: CreateOrderInput) => {
    if (!input.idempotencyKey) throw new Error("Checkout idempotency key is required");
    const { idempotencyKey, approvalToken } = input;
    return apiRequest<Order>("orders", {
      method: "POST", auth: "merchant",
      body: orderBody(input),
      headers: { "Idempotency-Key": idempotencyKey, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
    });
  },
  quoteRefund: (input: CreateRefundInput, signal?: AbortSignal) =>
    apiRequest<RefundQuote>("orders/refunds/quote", { method: "POST", body: input, auth: "merchant", signal }),
  reserveCardReturn: (orderId: string, kind: "refund" | "void", body: object, key: string, approvalToken?: string) =>
    postSaved<CardReturnClaim>(`orders/${orderId}/card-return`, { kind, body }, key, approvalToken),
  refund: (input: CreateRefundInput) =>
    postSaved<Order>("orders/refunds", refundBody(input), input.idempotencyKey, input.approvalToken),
  voidCompleted: ({ orderId, reason, approvalToken, idempotencyKey, expectedRegisterId, terminalConfirmed, terminalReference, terminalReturns }: VoidOrderInput) =>
    postSaved<Order>(`orders/${orderId}/void`, { reason, terminalConfirmed, terminalReference, terminalReturns, expectedRegisterId }, idempotencyKey, approvalToken),
  recordReprint: (orderId: string, input: RecordReceiptReprintInput) => apiRequest<{ recorded: true }>(`orders/${orderId}/reprints`, {
    method: "POST", body: input, auth: "merchant",
  }),
};
