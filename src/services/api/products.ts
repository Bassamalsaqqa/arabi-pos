import type { Product, StockMovement, StockMovementReason } from "@/types";
import { products, stockMovements } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export interface ProductListParams {
  categoryId?: string;
  search?: string;
  active?: "all" | "active" | "inactive";
  lowStock?: boolean;
  /** Default true; pass false to also include archived/inactive items. */
  includeInactive?: boolean;
}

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
  /** Find an active product by exact SKU or barcode match (case-insensitive). */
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
};
