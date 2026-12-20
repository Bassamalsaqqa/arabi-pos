import type { Product, StockMovement, StockMovementReason } from "@/types";
import { fitsUnit, toWesternDigits } from "@/utils/numbers";
import { getCurrentUserId, uid } from "./_utils";
import { products, stockMovements } from "./mockData";

export function scanStillMatches(product: Product, codes?: string[]) {
  return !codes?.length || codes.every(code => {
    const matches = products.filter(p => p.storeId === product.storeId && p.active &&
      [p.sku, p.barcode].some(value => value && toWesternDigits(value).trim().toLowerCase() === code));
    return matches.length === 1 && matches[0].id === product.id;
  });
}

type Change = {
  product: Product;
  delta: number;
  reason: StockMovementReason;
  note?: string;
};

/** Validate every line, including repeated SKUs, before touching the demo balances. */
export function recordStock(changes: Change[], referenceType: string, referenceId: string) {
  const totals = new Map<Product, number>();
  const entries = changes.map<StockMovement>(({ product, delta, reason, note }) => {
    if (!delta || !fitsUnit(delta, product.unit) || (reason !== "return" && (!product.active || !product.trackStock))) {
      throw new Error("Invalid stock movement");
    }
    const units = (totals.get(product) ?? Math.round((product.stockQty ?? 0) * 1000)) + Math.round(delta * 1000);
    if (units < 0 || units >= 1e12) throw new Error("Stock outside range");
    totals.set(product, units);
    return {
      id: uid("sm"), storeId: product.storeId, productId: product.id, productName: product.name,
      productNameAr: product.nameAr, unit: product.unit, delta, balanceAfter: units / 1000, reason, note,
      referenceType, referenceId, createdAt: new Date().toISOString(), createdByUserId: getCurrentUserId() ?? undefined,
    };
  });
  for (const [product, units] of totals) product.stockQty = units / 1000;
  stockMovements.unshift(...entries.slice().reverse());
  return entries;
}
