import type { StockCount } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteStockCountsApi = {
  list: () => apiRequest<StockCount[]>("stock-counts", { auth: "merchant" }),
  create: (body: { name: string; type: "full" | "cycle"; notes?: string; productIds?: string[] }) =>
    apiRequest<StockCount>("stock-counts", { method: "POST", body, auth: "merchant" }),
  updateItem: (countId: string, itemId: string, countedQuantity: number) =>
    apiRequest<StockCount>(`stock-counts/${countId}/items/${itemId}`, { method: "PATCH", body: { countedQuantity }, auth: "merchant" }),
  submit: (id: string) => apiRequest<StockCount>(`stock-counts/${id}/submit`, { method: "POST", auth: "merchant" }),
  approve: (id: string, approvalToken?: string) => apiRequest<StockCount>(`stock-counts/${id}/approve`, {
    method: "POST", auth: "merchant", headers: approvalToken ? { "X-Approval-Token": approvalToken } : undefined,
  }),
  cancel: (id: string) => apiRequest<StockCount>(`stock-counts/${id}/cancel`, { method: "POST", auth: "merchant" }),
};
