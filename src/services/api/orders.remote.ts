import type { CardReturnClaim } from "@/types/cardReturns";
import { orderBody, refundBody } from "@/services/approvalOperation";
import type { CheckoutStock, Order, ReceiptFilters, ReceiptPage, RecordReceiptReprintInput, RefundQuote } from "@/types";
import { authTokens } from "@/services/authTokens";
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

function checkout(input: CreateOrderInput, recoveryStore?: string) {
  if (!input.idempotencyKey) throw new Error("Checkout idempotency key is required");
  const { idempotencyKey, approvalToken } = input;
  return apiRequest<{ data: Order; stock?: CheckoutStock[] }>("orders", {
    method: "POST", auth: "merchant", keepEnvelope: true,
    body: orderBody(input),
    headers: {
      "Idempotency-Key": idempotencyKey, "X-Checkout-Stock": "1",
      ...(recoveryStore ? { "X-Checkout-Recovery": recoveryStore + "/" + input.cashierId } : {}),
      ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}),
    },
  });
}

function checkoutResult(key: string, cashSessionId: string) {
  return apiRequest<{ data: Order | null; stock?: CheckoutStock[] }>("orders/checkout-result?" + new URLSearchParams({ cashSessionId }), {
    headers: { "Idempotency-Key": key, "X-Checkout-Stock": "1" }, cache: "no-store", auth: "merchant", keepEnvelope: true,
  });
}

// A missing receipt permits a same-key retry. A positive lookup also needs the
// original command checked against the stored request, even after drawer close.
async function recoverCheckout(key: string, cashSessionId: string, command: CreateOrderInput) {
  if (command.idempotencyKey !== key || command.cashSessionId !== cashSessionId) throw new Error("Checkout changed");
  const login = authTokens.get("merchant");
  const result = await checkoutResult(key, cashSessionId);
  if (login !== authTokens.get("merchant")) throw new Error("Checkout session changed");
  if (result.data === null) return result;
  const proof = await apiRequest<{ matchedOrderId: string }>("orders/checkout-result", {
    method: "POST", auth: "merchant", cache: "no-store",
    headers: { "Idempotency-Key": key }, body: orderBody(command),
  });
  if (!proof?.matchedOrderId || proof.matchedOrderId !== result.data.id) throw new Error("Unverified checkout");
  return result;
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
  checkout,
  recoverCheckout,
  checkoutResult: (key: string, cashSessionId: string) => checkoutResult(key, cashSessionId).then(reply => reply.data),
  create: (input: CreateOrderInput) => checkout(input).then(reply => reply.data),
  quoteRefund: (input: CreateRefundInput, signal?: AbortSignal) =>
    apiRequest<RefundQuote>("orders/refunds/quote", { method: "POST", body: input, auth: "merchant", signal }),
  reserveCardReturn: (orderId: string, kind: "refund" | "void", body: object, key: string, approvalToken?: string) =>
    postSaved<CardReturnClaim>(`orders/${orderId}/card-return`, { kind, body }, key, approvalToken),
  checkCardReturn: (claim: CardReturnClaim, body: object, key: string, approvalToken?: string, signal?: AbortSignal) =>
    apiRequest<CardReturnClaim & { operatorId: string; storeId: string }>(
      `orders/${encodeURIComponent(claim.orderId)}/card-return/${encodeURIComponent(claim.id)}/check`, {
        method: "POST", auth: "merchant", cache: "no-store", signal, body: { kind: claim.kind, body },
        headers: { "Idempotency-Key": key, ...(approvalToken ? { "X-Approval-Token": approvalToken } : {}) },
      }),
  refund: (input: CreateRefundInput) =>
    postSaved<Order>("orders/refunds", refundBody(input), input.idempotencyKey, input.approvalToken),
  voidCompleted: ({ orderId, reason, approvalToken, idempotencyKey, expectedRegisterId, terminalConfirmed, terminalReference, terminalReturns }: VoidOrderInput) =>
    postSaved<Order>(`orders/${orderId}/void`, { reason, terminalConfirmed, terminalReference, terminalReturns, expectedRegisterId }, idempotencyKey, approvalToken),
  recordReprint: (orderId: string, input: RecordReceiptReprintInput) => apiRequest<{ recorded: true }>(`orders/${orderId}/reprints`, {
    method: "POST", body: input, auth: "merchant",
  }),
};
