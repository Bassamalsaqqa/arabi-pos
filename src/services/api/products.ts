import type { Product, StockMovement, StockMovementReason } from "@/types";
import { categories, products, stockMovements } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export interface ProductListParams {
  till?: boolean;
  categoryId?: string;
  search?: string;
  active?: "all" | "active" | "inactive";
  lowStock?: boolean;
  /** Default true; pass false to also include archived/inactive items. */
  includeInactive?: boolean;
}

export interface CatalogImportRow {
  name?: string;
  category?: string;
  price?: string | number;
  cost?: string | number;
  sku?: string;
  barcode?: string;
  active?: string | boolean;
  soldOut?: string | boolean;
  trackStock?: string | boolean;
  lowStockThreshold?: string | number;
  unit?: string;
  productType?: string;
}

export interface CatalogImportPreview {
  rows: Array<{
    row: number;
    action: "create" | "update" | "invalid";
    productId?: string;
    errors: string[];
    data: Record<string, unknown>;
  }>;
  summary: { create: number; update: number; invalid: number; total: number };
}

export type ProductBulkUpdate =
  | { productIds: string[]; operation: "set_price" | "set_cost" | "adjust_price_percent" | "adjust_cost_percent"; value: number }
  | { productIds: string[]; operation: "set_sold_out"; value: boolean };

function isLow(p: Product): boolean {
  if (!p.trackStock) return false;
  const threshold = p.lowStockThreshold ?? 5;
  return (p.stockQty ?? 0) <= threshold;
}

export const productsApi = {
  list: (params?: ProductListParams) => {
    let arr = products.filter((p) => p.storeId === getCurrentStoreId());
    if (params?.categoryId) arr = arr.filter((p) => p.categoryId === params.categoryId);
    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      arr = arr.filter((p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku?.toLowerCase().includes(q) ||
        p.barcode?.toLowerCase().includes(q),
      );
    }
    if (params?.active === "active") arr = arr.filter((p) => p.active);
    else if (params?.active === "inactive") arr = arr.filter((p) => !p.active);
    else if (params?.includeInactive === false) arr = arr.filter((p) => p.active);
    if (params?.lowStock) arr = arr.filter(isLow);
    return ok(arr.map((p) => ({ ...p })));
  },
  matches: (code: string) => {
    const key = code.trim().toLowerCase();
    return ok(products.filter(p => p.active && p.storeId === getCurrentStoreId()
      && key && [p.sku, p.barcode].some(id => id?.toLowerCase() === key)).map(p => ({ ...p })));
  },
  findByCode: (code: string) => {
    const q = code.trim().toLowerCase();
    if (!q) return ok<Product | null>(null);
    const match = products.find(
      (p) => p.storeId === getCurrentStoreId() && p.active && (
        p.sku?.toLowerCase() === q || p.barcode?.toLowerCase() === q
      ),
    );
    return ok<Product | null>(match ? { ...match } : null);
  },
  create: (data: Omit<Product, "id" | "storeId">) => {
    const p: Product = { ...data, id: uid("p"), storeId: getCurrentStoreId() };
    products.push(p);
    return ok(p);
  },
  duplicate: (id: string) => {
    const p = products.find((x) => x.id === id);
    if (!p) return ok<Product | null>(null);
    const copy: Product = {
      ...p,
      id: uid("p"),
      name: `${p.name} (نسخة)`,
      sku: p.sku ? `${p.sku}-2` : undefined,
      barcode: undefined,
      stockQty: 0,
    };
    products.push(copy);
    return ok(copy);
  },
  update: (id: string, patch: Partial<Product>) => {
    const p = products.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    return ok(p ? { ...p } : null);
  },
  /** Soft-archive instead of hard-deleting. */
  archive: (id: string) => {
    const p = products.find((x) => x.id === id);
    if (p) p.active = false;
    return ok(p ? { ...p } : null);
  },
  restore: (id: string) => {
    const p = products.find((x) => x.id === id);
    if (p) p.active = true;
    return ok(p ? { ...p } : null);
  },
  remove: (id: string) => {
    // Kept for compatibility — performs an archive (soft delete).
    const p = products.find((x) => x.id === id);
    if (p) p.active = false;
    return ok({ ok: true });
  },
  adjustStock: (id: string, data: { delta: number; reason: StockMovementReason; note?: string; userId?: string }) => {
    const p = products.find((x) => x.id === id);
    if (!p) return ok<StockMovement | null>(null);
    p.trackStock = true;
    p.stockQty = Math.max(0, (p.stockQty ?? 0) + data.delta);
    const m: StockMovement = {
      id: uid("sm"),
      storeId: getCurrentStoreId(),
      productId: id,
      productName: p.name,
      delta: data.delta,
      reason: data.reason,
      note: data.note,
      createdAt: new Date().toISOString(),
      createdByUserId: data.userId,
    };
    stockMovements.unshift(m);
    return ok(m);
  },
  movements: (productId?: string) => {
    let arr = stockMovements.filter((m) => m.storeId === getCurrentStoreId());
    if (productId) arr = arr.filter((m) => m.productId === productId);
    return ok(arr.slice(0, 50).map((m) => ({ ...m })));
  },
  lowStock: () => ok(products.filter((p) => p.storeId === getCurrentStoreId() && p.active && isLow(p)).map((p) => ({ ...p }))),
  previewImport: (rows: CatalogImportRow[]) => {
    const storeProducts = products.filter((p) => p.storeId === getCurrentStoreId());
    const result = rows.map((row, index) => {
      const sku = String(row.sku ?? "").trim().toLowerCase();
      const barcode = String(row.barcode ?? "").trim().toLowerCase();
      const product = storeProducts.find((p) => (sku && p.sku?.toLowerCase() === sku) || (barcode && p.barcode?.toLowerCase() === barcode));
      const errors = !String(row.name ?? "").trim() || !String(row.category ?? "").trim() || Number(row.price) < 0 || !Number.isFinite(Number(row.price))
        ? ["invalid_required_fields"] : [];
      return { row: index + 2, action: errors.length ? "invalid" as const : product ? "update" as const : "create" as const, productId: product?.id, errors, data: { ...row } };
    });
    return ok<CatalogImportPreview>({
      rows: result,
      summary: {
        create: result.filter((r) => r.action === "create").length,
        update: result.filter((r) => r.action === "update").length,
        invalid: result.filter((r) => r.action === "invalid").length,
        total: result.length,
      },
    });
  },
  applyImport: async (rows: CatalogImportRow[], _idempotencyKey?: string) => {
    const preview = await productsApi.previewImport(rows);
    if (preview.summary.invalid) throw new Error("Import contains invalid rows.");
    const storeId = getCurrentStoreId();
    const changed = preview.rows.map((row, index) => {
      const source = rows[index];
      const category = categories.find((item) => item.storeId === storeId && item.name.toLowerCase() === String(source.category).trim().toLowerCase());
      if (!category) throw new Error("Category not found.");
      const booleanValue = (value: unknown) => ["1", "true", "yes", "y"].includes(String(value).trim().toLowerCase());
      const patch: Omit<Product, "id" | "storeId"> = {
        name: String(source.name).trim(), categoryId: category.id, price: Number(source.price),
        cost: source.cost === "" || source.cost == null ? undefined : Number(source.cost),
        sku: String(source.sku ?? "").trim() || undefined, barcode: String(source.barcode ?? "").trim() || undefined,
        active: source.active == null ? true : booleanValue(source.active), soldOut: booleanValue(source.soldOut),
        modifierGroupIds: [], trackStock: booleanValue(source.trackStock),
        lowStockThreshold: Number(source.lowStockThreshold ?? 5),
        unit: ["piece", "box", "kg", "liter"].includes(String(source.unit)) ? source.unit as Product["unit"] : "piece",
        productType: ["retail_item", "prepared_item", "service"].includes(String(source.productType)) ? source.productType as Product["productType"] : "retail_item",
      };
      const existing = row.productId ? products.find((product) => product.id === row.productId && product.storeId === storeId) : undefined;
      if (existing) {
        Object.assign(existing, patch, { modifierGroupIds: existing.modifierGroupIds });
        return { ...existing };
      }
      const product: Product = { ...patch, id: uid("p"), storeId, stockQty: 0 };
      products.push(product);
      return { ...product };
    });
    return ok({ products: changed, summary: preview.summary });
  },
  bulkUpdate: (input: ProductBulkUpdate) => {
    const selected = products.filter((p) => p.storeId === getCurrentStoreId() && input.productIds.includes(p.id));
    selected.forEach((p) => {
      if (input.operation === "set_sold_out") p.soldOut = input.value;
      else if (input.operation === "set_price") p.price = input.value;
      else if (input.operation === "set_cost") p.cost = input.value;
      else if (input.operation === "adjust_price_percent") p.price = Math.max(0, Math.round(p.price * (1 + input.value / 100) * 100) / 100);
      else p.cost = Math.max(0, Math.round((p.cost ?? 0) * (1 + input.value / 100) * 100) / 100);
    });
    return ok(selected.map((p) => ({ ...p })));
  },
};
