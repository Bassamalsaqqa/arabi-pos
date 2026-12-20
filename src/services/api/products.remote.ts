import type { Product, StockMovement, StockMovementReason } from "@/types";
import { apiRequest } from "@/services/http";
import { postDocument } from "@/services/documentPost";
import { createClientId } from "@/utils/runtime";
import type { CatalogImportPreview, CatalogImportRow, ProductBulkUpdate, ProductListParams } from "./products";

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

export const remoteProductsApi = {
  list: (params?: ProductListParams) => apiRequest<Product[]>(`products${queryString(params)}`, { auth: "merchant" }),
  findByCode: (code: string) => apiRequest<Product | null>(`products/find-by-code?code=${encodeURIComponent(code)}`, { auth: "merchant" }),
  matches: (code: string) => apiRequest<Product[]>("products/find-by-code?matches=1&code=" + encodeURIComponent(code), { auth: "merchant" }),
  create: (data: Omit<Product, "id" | "storeId">) => postDocument<Product>("products", { ...data, categoryId: data.categoryId || undefined }),
  duplicate: (id: string) => postDocument<Product>("products/" + id + "/duplicate", {}),
  update: (id: string, patch: Partial<Product>) => apiRequest<Product>(`products/${id}`, {
    method: "PATCH", body: "cost" in patch ? { ...patch, cost: patch.cost ?? null } : patch, auth: "merchant",
  }),
  archive: (id: string) => apiRequest<Product>(`products/${id}/archive`, { method: "POST", auth: "merchant" }),
  restore: (id: string) => apiRequest<Product>(`products/${id}/restore`, { method: "POST", auth: "merchant" }),
  remove: async (id: string) => {
    await apiRequest<Product>(`products/${id}/archive`, { method: "POST", auth: "merchant" });
    return { ok: true };
  },
  adjustStock: (id: string, data: { delta: number; reason: StockMovementReason; note?: string; userId?: string }) =>
    postDocument<StockMovement>("products/" + id + "/stock-movements", { delta: data.delta, reason: data.reason, note: data.note }),
  movements: (productId?: string) => productId
    ? apiRequest<StockMovement[]>(`products/${productId}/stock-movements`, { auth: "merchant" })
    : Promise.resolve([]),
  lowStock: () => apiRequest<Product[]>("products/low-stock", { auth: "merchant" }),
  previewImport: (rows: CatalogImportRow[]) => apiRequest<CatalogImportPreview>("products/import/preview", {
    method: "POST", body: { rows }, auth: "merchant",
  }),
  applyImport: (rows: CatalogImportRow[], idempotencyKey: string = createClientId()) => apiRequest<{ products: Product[]; summary: CatalogImportPreview["summary"] }>("products/import/apply", {
    method: "POST", body: { rows }, auth: "merchant", headers: { "Idempotency-Key": idempotencyKey },
  }),
  bulkUpdate: (input: ProductBulkUpdate) => postDocument<Product[]>("products/bulk", input, undefined, "PATCH"),
};
