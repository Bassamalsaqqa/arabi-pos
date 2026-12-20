import type { Product, StockBalance, StockMovement, StockMovementReason } from "@/types";
import { fitsUnit, toWesternDigits } from "@/utils/numbers";
import { getCurrentUserId, uid } from "./_utils";
import { inventoryTransfers, orders, products, stockMovements } from "./mockData";

export function scanStillMatches(product: Product, codes?: string[], chosen?: string[]) {
  if (chosen?.some(code => ![product.sku, product.barcode].some(value => value && toWesternDigits(value).trim().toLowerCase() === code))) return false;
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
    const reconcile = referenceType === "stock_count" && reason === "correction" && !fitsUnit(product.stockQty ?? 0, product.unit);
    if (!delta || (!reconcile && !fitsUnit(delta, product.unit)) || (reason !== "return" && (!product.active || !product.trackStock))) {
      throw new Error("Invalid stock movement");
    }
    const units = (totals.get(product) ?? Math.round((product.stockQty ?? 0) * 1000)) + Math.round(delta * 1000);
    if (units < 0 || units >= 1e12 || (reconcile && !fitsUnit(units / 1000, product.unit))) throw new Error("Stock outside range");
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

export function stockBalance(product: Product): StockBalance {
  const { id, storeId } = product;
  const units = (qty: number) => Math.round(qty * 1000);
  const changes: StockBalance["changes"] = {};
  let total = 0, missingSources = 0;
  for (const row of stockMovements) {
    if (row.storeId !== storeId || row.productId !== id) continue;
    const key = row.referenceType === "opening" || row.referenceType === "catalog_import" ? "opening" :
      row.referenceType === "stock_count" ? "count" : row.reason;
    const delta = units(row.delta);
    total += delta;
    changes[key] = (units(changes[key] ?? 0) + delta) / 1000;
    if (!row.referenceId || !row.referenceType) missingSources++;
  }
  let incoming = 0, outgoing = 0, lost = 0, broken = 0, returnedDamaged = 0;
  for (const transfer of inventoryTransfers) {
    if (!transfer.sentAt) continue;
    for (const line of transfer.items) {
      if (transfer.destinationStoreId === storeId && line.destinationProductId === id) incoming += units(line.inTransitQuantity);
      if (transfer.sourceStoreId === storeId && line.sourceProductId === id) {
        outgoing += units(line.inTransitQuantity);
        lost += units(line.missingQuantity);
        broken += units(line.damagedQuantity);
      }
    }
  }
  for (const order of orders) {
    if (order.storeId !== storeId || !order.refundOfOrderId) continue;
    for (const line of order.items) {
      if (line.productId === id && line.returnDisposition === "damaged") returnedDamaged -= units(line.quantity);
    }
  }
  const stockQty = product.stockQty ?? 0;
  return { stockQty, net: total / 1000, unexplained: (units(stockQty) - total) / 1000, missingSources, changes,
    incoming: incoming / 1000, outgoing: outgoing / 1000, lost: lost / 1000, broken: broken / 1000, returnedDamaged: returnedDamaged / 1000 };
}
