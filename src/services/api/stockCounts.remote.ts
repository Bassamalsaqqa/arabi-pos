import type { CountInput, CountObservation, PageResult, StockCount, StockCountItem, StockCountSummary } from "@/types";
import { apiRequest } from "@/services/http";
import { postDocument } from "@/services/documentPost";

export const remoteStockCountsApi = {
  page: (cursor?: string) => apiRequest<PageResult<StockCountSummary>>("stock-counts?summary=1" +
    (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { auth: "merchant" }),
  get: (id: string) => apiRequest<StockCount>("stock-counts/" + id, { auth: "merchant" }),
  create: (input: CountInput) => postDocument<StockCount>("stock-counts", input),
  updateItem: (countId: string, itemId: string, input: CountObservation) =>
    postDocument<StockCountItem>(`stock-counts/${countId}/items/${itemId}?line=1`, input, undefined, "PATCH"),
  transition: (id: string, action: "submit" | "reopen" | "cancel" | "approve", reviewVersion: number) =>
    apiRequest<StockCount>(`stock-counts/${id}/${action}`, { auth: "merchant", method: "POST", body: { reviewVersion } }),
};
