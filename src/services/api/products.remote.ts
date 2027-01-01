import type { Product, ProductPatch, StockAdjustment, StockBalance, StockMovement } from "@/types";
import { apiRequest } from "@/services/http";
import { postDocument, reserveDocument } from "@/services/documentPost";
import { pendingDocument } from "@/services/pendingDocument";
import type { ImportPolicy, CatalogImportPreview, CatalogImportRow, ProductBulkUpdate, ProductListParams } from "./products";

function queryString(params?: ProductListParams): string {
  const query = new URLSearchParams();
  if (params?.till) query.set("till", "1");
  if (params?.categoryId) query.set("categoryId", params.categoryId);
  if (params?.search) query.set("search", params.search);
  if (params?.active) query.set("active", params.active);
  if (params?.lowStock !== undefined) query.set("lowStock", String(params.lowStock));
  if (params?.includeInactive !== undefined) query.set("includeInactive", String(params.includeInactive));
  const value = query.toString();
  return value ? `?${value}` : "";
}

const adjustments = pendingDocument<StockAdjustment, StockMovement>({
  path: id => `products/${id}/stock-movements`,
  valid: body => Number.isFinite(body.delta) && body.delta !== 0 && ["restock", "correction", "damage", "waste"].includes(body.reason)
    && (body.expectedScanCode === undefined || (typeof body.expectedScanCode === "string" && !!body.expectedScanCode.trim() && body.expectedScanCode.length <= 80))
    && (body.expectedSaleUnit === undefined || ["kg", "liter", "piece", "box"].includes(body.expectedSaleUnit))
    && (body.note === undefined || typeof body.note === "string"),
  confirmed: (saved, body, id) => !!saved.id && saved.productId === id && saved.reason === body.reason && saved.delta === body.delta,
  rejected: error => !!(error.fields?.expectedScanCode || error.fields?.expectedSaleUnit || error.fields?.delta || error.fields?.reason || error.fields?.stockQty),
});

export const remoteProductsApi = {
  list: (params?: ProductListParams, signal?: AbortSignal) => apiRequest<Product[]>(`products${queryString(params)}`, {
    auth: "merchant", signal, headers: params?.till ? { "X-Checkout-Stock": "1" } : undefined,
  }),
  findByCode: (code: string) => apiRequest<Product | null>(`products/find-by-code?code=${encodeURIComponent(code)}`, { auth: "merchant" }),
  matches: (code: string) => apiRequest<Product[]>("products/find-by-code?matches=1&code=" + encodeURIComponent(code), { auth: "merchant" }),
  create: (data: Omit<Product, "id" | "storeId">) => postDocument<Product>("products", { ...data, categoryId: data.categoryId || undefined }),
  duplicate: (id: string) => postDocument<Product>("products/" + id + "/duplicate", {}),
  update: (id: string, patch: ProductPatch) => apiRequest<Product>(`products/${id}`, {
    method: "PATCH", body: "cost" in patch ? { ...patch, cost: patch.cost ?? null } : patch, auth: "merchant",
  }),
  archive: (id: string) => apiRequest<Product>(`products/${id}/archive`, { method: "POST", auth: "merchant" }),
  restore: (id: string) => apiRequest<Product>(`products/${id}/restore`, { method: "POST", auth: "merchant" }),
  remove: async (id: string) => {
    await apiRequest<Product>(`products/${id}/archive`, { method: "POST", auth: "merchant" });
    return { ok: true };
  },
  pendingAdjustment: adjustments.read,
  adjustStock: adjustments.post,
  balance: (id: string) => apiRequest<StockBalance>("products/" + id + "/stock-balance", { auth: "merchant" }),
  movements: (productId?: string, before?: string) => productId
    ? apiRequest<StockMovement[]>(`products/${productId}/stock-movements` + (before ? "?before=" + encodeURIComponent(before) : ""), { auth: "merchant" })
    : Promise.resolve([]),
  lowStock: () => apiRequest<Product[]>("products/low-stock", { auth: "merchant" }),
  previewImport: async (rows: CatalogImportRow[], policy: ImportPolicy) => {
    const attempt = await reserveDocument("products/import", { rows, policy });
    const result = await apiRequest<CatalogImportPreview>("products/import/preview", {
      method: "POST", body: { rows, policy }, auth: "merchant", headers: { "Idempotency-Key": attempt.key },
    });
    if (result.summary.invalid || result.applied) attempt.finish();
    return result;
  },
  applyImport: async (rows: CatalogImportRow[], policy: ImportPolicy, previewId: string) => {
    const attempt = await reserveDocument("products/import", { rows, policy });
    const result = await apiRequest<{ products: Product[]; summary: CatalogImportPreview["summary"] }>("products/import/apply", {
      method: "POST", body: { rows, policy, previewId }, auth: "merchant", headers: { "Idempotency-Key": attempt.key },
    });
    attempt.finish();
    return result;
  },
  bulkUpdate: (input: ProductBulkUpdate) => postDocument<Product[]>("products/bulk", input, undefined, "PATCH"),
};
