import type { Order, ReceiptFilters, ReceiptPage, RecordReceiptReprintInput, RefundQuote } from "@/types";
import { apiRequest } from "@/services/http";
import { postDocument } from "@/services/documentPost";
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
        items: input.items.map(({ productId, unitPrice, unit, scannedCodes, chosenCodes, quantity, modifiers, discount }) => ({
          productId, expectedUnitPrice: unitPrice, expectedUnit: unit, scannedCodes, chosenCodes, quantity, discount,
          modifiers: modifiers.map(({ optionId, groupId, priceDelta }) => ({ optionId, groupId, expectedDelta: priceDelta })),
        })),
      },
      headers: { "Idempotency-Key": idempotencyKey, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
    });
  },
  quoteRefund: (input: CreateRefundInput, signal?: AbortSignal) =>
    apiRequest<RefundQuote>("orders/refunds/quote", { method: "POST", body: input, auth: "merchant", signal }),
  refund: ({ approvalToken, idempotencyKey: _id, cashierId: _actor, ...body }: CreateRefundInput) =>
    postDocument<Order>("orders/refunds", body, approvalToken),
  voidCompleted: ({ orderId, reason, approvalToken, terminalConfirmed, terminalReference }: VoidOrderInput) =>
    apiRequest<Order>(`orders/${orderId}/void`, {
      method: "POST", body: { reason, terminalConfirmed, terminalReference }, auth: "merchant",
      headers: approvalToken ? { "X-Approval-Token": approvalToken } : undefined,
    }),
  recordReprint: (orderId: string, input: RecordReceiptReprintInput) => apiRequest<{ recorded: true }>(`orders/${orderId}/reprints`, {
    method: "POST", body: input, auth: "merchant",
  }),
};
