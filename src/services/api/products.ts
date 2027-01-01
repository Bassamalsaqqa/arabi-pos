import { catalogAccess } from "./catalogAccess.mock";
import { adjustedPrice, editProduct, matchesBasis } from "./costs.mock";
import { ApiError } from "@/services/http";
import { costPreview } from "@/utils/purchases";
import type { CostPreview, Product, ProductPatch, ProductUnit, StockAdjustment, StockMovement } from "@/types";
import { matchesCode } from "@/utils/resolveScan";
import { previewCatalog, applyCatalog } from "./catalogImport.mock";
import { recordStock, stockBalance } from "./stock.mock";
import { fitsUnit, readMoney } from "@/utils/numbers";
import { categories, orders, products, stockMovements } from "./mockData";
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

export type ImportPolicy = "create" | "update";

export interface CatalogImportRow {
  nameAr?: string;
  openingQty?: string | number;
  name?: string;
  category?: string;
  price?: string | number;
  cost?: string | number;
  costAmount?: string | number;
  costQuantity?: string | number;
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
  previewId?: string;
  applied?: boolean;
  rows: Array<{
    row: number;
    action: "create" | "update" | "invalid";
    productId?: string;
    errors: string[];
    data: Partial<Product> & { openingQty?: number };
    previous?: Partial<Product> | null;
  }>;
  summary: { create: number; update: number; invalid: number; total: number };
}

export type ProductBulkUpdate = {
  expectedSaleUnits?: Record<string, ProductUnit>;
  expectedValues?: Record<string, CostPreview | boolean>;
} & (
  | { productIds: string[]; operation: "set_price" | "set_cost" | "adjust_price_percent" | "adjust_cost_percent"; value: number }
  | { productIds: string[]; operation: "set_sold_out"; value: boolean });

function isLow(p: Product): boolean {
  if (!p.trackStock) return false;
  const threshold = p.lowStockThreshold ?? 5;
  return (p.stockQty ?? 0) <= threshold;
}

function item(id: string) {
  const product = products.find(p => p.id === id && p.storeId === getCurrentStoreId());
  if (!product) throw new Error("Item unavailable");
  return product;
}

function validateProduct(data: Partial<Product>, original?: Product) {
  for (const code of [data.sku, data.barcode]) {
    if (code && products.some(p => p.storeId === getCurrentStoreId() && p.id !== original?.id && matchesCode(p, code))) throw new Error("Duplicate code");
  }
  if (original && data.stockQty != null && original.stockQty !== data.stockQty) throw new Error("Use a stock movement");
  if (original && data.unit && data.unit !== (original.unit ?? "piece") && (original.stockQty ||
    stockMovements.some(m => m.storeId === original.storeId && m.productId === original.id) ||
    orders.some(o => o.storeId === original.storeId && o.items.some(i => i.productId === original.id)))) {
    throw new ApiError(422, "validation_failed", "A product with history must keep its unit.", { unit: ["Check history"] });
  }
  if (original?.stockQty && data.trackStock === false) throw new Error("Verify stock");
  if (data.lowStockThreshold !== undefined && (data.lowStockThreshold < 0 || !fitsUnit(data.lowStockThreshold, data.unit ?? original?.unit))) {
    throw new ApiError(422, "validation_failed", "Check the alert quantity.", { lowStockThreshold: ["Check quantity"] });
  }
  if (data.categoryId && !categories.some(c => c.active && c.storeId === getCurrentStoreId() && c.id === data.categoryId)) throw new Error("Choose a category");
  if ((data.price != null && readMoney(String(data.price)) === null) || (data.cost != null && readMoney(String(data.cost)) === null)) throw new Error("Check amounts");
}

function stalePreview(): never {
  const message = "Review the latest product values.";
  throw new ApiError(422, "validation_failed", message, { expectedValues: [message] });
}

function productView(showCost: boolean) {
  return ({ cost, costBasis, recipe, modifierGroupIds, ...product }: Product): Product => ({
    ...product, modifierGroupIds: [...modifierGroupIds],
    ...(showCost ? { cost, costBasis, recipe } : {}),
  });
}

function codeMatches(code: string) {
  const { storeId, canEdit } = catalogAccess();
  return products.filter(p => p.active && p.storeId === storeId && matchesCode(p, code)).map(productView(canEdit));
}

export const productsApi = {
  list: (params?: ProductListParams) => {
    const { storeId, canEdit } = catalogAccess();
    let arr = products.filter((p) => p.storeId === storeId);
    if (params?.categoryId) arr = arr.filter((p) => p.categoryId === params.categoryId);
    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      arr = arr.filter((p) =>
        p.name.toLowerCase().includes(q) || p.nameAr?.toLowerCase().includes(q) ||
        p.sku?.toLowerCase().includes(q) ||
        p.barcode?.toLowerCase().includes(q),
      );
    }
    if (params?.active === "active") arr = arr.filter((p) => p.active);
    else if (params?.active === "inactive") arr = arr.filter((p) => !p.active);
    else if (params?.includeInactive === false) arr = arr.filter((p) => p.active);
    if (params?.lowStock) arr = arr.filter(isLow);
    return ok(arr.map(productView(canEdit && !params?.till)));
  },
  matches: (code: string) => ok(codeMatches(code)),
  findByCode: (code: string) => {
    const matches = codeMatches(code);
    if (matches.length > 1) throw new Error("Ambiguous product");
    return ok<Product | null>(matches[0] ?? null);
  },
  create: (data: Omit<Product, "id" | "storeId">) => {
    const { storeId } = catalogAccess("catalog.write");
    if (data.stockQty) catalogAccess("inventory.adjust");
    validateProduct(data);
    const p: Product = { ...data, costBasis: undefined, id: uid("p"), storeId, stockQty: 0 };
    if ((data.stockQty ?? 0) < 0 || (data.stockQty && (!fitsUnit(data.stockQty, data.unit) || !data.active || !data.trackStock))) throw new Error("Check stock");
    if (!p.categoryId) {
      let general = categories.find(c => c.storeId === storeId && c.active && c.name === "General");
      if (!general) {
        general = { id: uid("c"), storeId, name: "General", nameAr: "عام", color: "", active: true, sortOrder: 0 };
        categories.push(general);
      }
      p.categoryId = general.id;
    }
    if (data.stockQty) recordStock([{ product: p, delta: data.stockQty, reason: "correction" }], "opening", p.id);
    products.push(p);
    return ok({ ...p });
  },
  duplicate: (id: string) => {
    catalogAccess("catalog.write");
    const p = item(id);
    const copy: Product = { ...p, id: uid("p"), name: p.name + " (Copy)", nameAr: p.nameAr && p.nameAr + " (نسخة)",
      sku: undefined, barcode: undefined, stockQty: 0, menuVisible: false, active: false };
    products.push(copy);
    return ok({ ...copy });
  },
  update: (id: string, { expectedCost, expectedSaleUnit, ...patch }: ProductPatch) => {
    catalogAccess("catalog.write");
    const p = item(id);
    const unit = p.unit ?? "piece";
    // JSON omits undefined values. Only cost has an explicit clear operation.
    if (patch.unit === undefined) delete patch.unit;
    if (patch.trackStock === undefined) delete patch.trackStock;
    if (patch.lowStockThreshold === undefined) delete patch.lowStockThreshold;
    const unchanged = () => !p.costBasis && (Object.keys(patch) as (keyof Product)[]).every(key =>
      key === "modifierGroupIds" ? patch[key]?.length === p[key].length && patch[key].every(id => p[key].includes(id))
        : (patch[key] ?? null) === (p[key] ?? null));
    if (expectedSaleUnit !== undefined && expectedSaleUnit !== unit) {
      if (patch.unit === unit && ["piece", "box", "kg", "liter"].includes(expectedSaleUnit) && unchanged()) return ok({ ...p });
      throw new ApiError(422, "validation_failed", "Review the current sale unit.", { expectedSaleUnit: ["Changed"] });
    }
    validateProduct(patch, p);
    const unitChanged = patch.unit !== undefined && patch.unit !== unit;
    if (unitChanged && patch.lowStockThreshold === undefined) {
      if (patch.trackStock ?? p.trackStock) {
        throw new ApiError(422, "validation_failed", "Set the alert quantity for the new unit.", { lowStockThreshold: ["Required"] });
      }
      patch.lowStockThreshold = 0;
    }
    const replaceBasis = !!p.costBasis && unitChanged;
    const hasCost = "cost" in patch;
    if (replaceBasis || hasCost) {
      const matches = hasCost && (expectedCost === undefined ? !replaceBasis && (patch.cost ?? null) === (p.cost ?? null)
        : p.costBasis ? matchesBasis(p.costBasis, expectedCost) : expectedCost === costPreview(p));
      if (!matches) {
        if (unchanged()) return ok({ ...p });
        throw new ApiError(422, "validation_failed", "Review the latest product cost.", { expectedCost: ["Changed"] });
      }
    }
    Object.assign(p, editProduct(p, { ...patch, storeId: p.storeId, id: p.id }, replaceBasis));
    return ok({ ...p });
  },
  archive: (id: string) => {
    catalogAccess("catalog.write");
    const p = item(id);
    p.active = false;
    return ok({ ...p });
  },
  restore: (id: string) => {
    catalogAccess("catalog.write");
    const p = item(id);
    validateProduct({ categoryId: p.categoryId }, p);
    p.active = true;
    return ok({ ...p });
  },
  remove: (id: string) => {
    catalogAccess("catalog.write");
    item(id).active = false;
    return ok({ ok: true });
  },
  pendingAdjustment: () => null,
  adjustStock: (id: string, data: StockAdjustment & { userId?: string }, _retryKey?: string) => {
    catalogAccess("inventory.adjust");
    if (data.expectedScanCode !== undefined) {
      const owners = codeMatches(data.expectedScanCode);
      if (owners.length !== 1 || owners[0].id !== id) {
        throw new ApiError(422, "validation_failed", "Scan the product again.", { expectedScanCode: ["Changed"] });
      }
    }
    if (data.expectedSaleUnit && data.expectedSaleUnit !== (item(id).unit ?? "piece")) stalePreview();
    const allowed = data.reason === "correction" || (data.reason === "restock" && data.delta > 0) ||
      (["damage", "waste"].includes(data.reason) && data.delta < 0);
    if (!allowed) throw new Error("Check movement");
    return ok(recordStock([{ ...data, product: item(id) }], "manual", id)[0]);
  },
  balance: (id: string) => {
    catalogAccess("inventory.adjust");
    return ok(stockBalance(item(id)));
  },
  movements: (productId?: string, before?: string) => {
    const { storeId } = catalogAccess("inventory.adjust");
    let arr = stockMovements.filter((m) => m.storeId === storeId);
    if (productId) arr = arr.filter((m) => m.productId === productId);
    const start = before ? arr.findIndex(row => row.id === before) + 1 : 0;
    return ok(arr.slice(start, start + 50).map((m) => ({ ...m })));
  },
  lowStock: () => {
    const { storeId } = catalogAccess("catalog.write");
    return ok(products.filter((p) => p.storeId === storeId && p.active && isLow(p)).map(productView(true)));
  },
  previewImport: async (rows: CatalogImportRow[], policy: ImportPolicy) => ok(previewCatalog(rows, policy)),
  applyImport: async (rows: CatalogImportRow[], policy: ImportPolicy, previewId: string) => ok(applyCatalog(rows, policy, previewId)),
  bulkUpdate: (input: ProductBulkUpdate) => {
    catalogAccess("catalog.write");
    if (!input.productIds.length || new Set(input.productIds).size !== input.productIds.length) throw new Error("Check products");
    if (input.expectedSaleUnits && Object.keys(input.expectedSaleUnits).length !== input.productIds.length) stalePreview();
    if (input.expectedValues && Object.keys(input.expectedValues).length !== input.productIds.length) stalePreview();
    const staged = input.productIds.map(id => {
      const p = item(id);
      if (!p.active) throw new Error("Inactive product");
      if (input.expectedSaleUnits && input.expectedSaleUnits[id] !== (p.unit ?? "piece")) stalePreview();
      const costEdit = input.operation === "set_cost" || input.operation === "adjust_cost_percent";
      if (costEdit && p.costBasis) {
        if (!matchesBasis(p.costBasis, input.expectedValues?.[id])) stalePreview();
      } else if (input.expectedValues) {
        const current = input.operation.includes("price") ? p.price : p.cost;
        const expected = input.operation === "set_sold_out" ? !!p.soldOut : current == null ? null : Math.round(current * 100);
        if (input.expectedValues[id] !== expected) stalePreview();
      }
      if (input.operation === "set_sold_out") return { ...p, soldOut: input.value };
      const percent = input.operation.startsWith("adjust");
      const key = input.operation.includes("price") ? "price" : "cost";
      const amount = readMoney(String(input.value), percent);
      if (amount == null || (percent && (amount < -100 || amount > 10000 || p[key] == null))) throw new Error("Check value");
      const price = percent ? adjustedPrice(p, key, amount) : amount;
      if (price > 9999999999.99) throw new Error("Check value");
      return editProduct(p, { [key]: price }, costEdit && (!percent || amount !== 0));
    });
    staged.forEach(p => Object.assign(item(p.id), p));
    return ok(staged);
  },
};
