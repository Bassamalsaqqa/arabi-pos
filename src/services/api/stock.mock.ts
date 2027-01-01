import type { InventoryTransferItem, Order, Product, StockBalance, StockMovement, StockMovementReason } from "@/types";
import { ApiError } from "@/services/http";
import type { RefundLineInput } from "./orders";
import { pendingReservations, trackedAtSale } from "./cardRecovery.mock";
import { stockCostSnapshot } from "./costs.mock";
import { matchesCode } from "@/utils/resolveScan";
import { fitsUnit } from "@/utils/numbers";
import { getCurrentUserId, uid } from "./_utils";
import { inventoryTransfers, orders, products, stockMovements } from "./mockData";

export function scanStillMatches(product: Product, codes?: string[], chosen?: string[]) {
  if (chosen?.some(code => !matchesCode(product, code))) return false;
  return !codes?.length || codes.every(code => {
    const matches = products.filter(p => p.storeId === product.storeId && p.active &&
      matchesCode(p, code));
    return matches.length === 1 && matches[0].id === product.id;
  });
}

type Change = {
  product: Product;
  delta: number;
  reason: StockMovementReason;
  transferItem?: InventoryTransferItem;
  note?: string;
};

function restorations(sale: Order, lines?: RefundLineInput[]) {
  const selected = lines && new Map(lines.filter(line => line.disposition === "restock").map(line => [line.orderItemId, line.quantity]));
  return sale.items.flatMap(item => {
    const delta = selected ? selected.get(item.id) : item.quantity;
    return delta != null && trackedAtSale(sale, item) ? [{ item, delta }] : [];
  });
}

function restockBlocked(): never {
  throw new ApiError(422, "VALIDATION", "Cannot restock this quantity.", { restock: ["Check stock and disposition."] });
}

function checkPendingSpace(balances: Map<Product, number>, exceptSale?: string) {
  const remaining = new Map([...balances].map(([product, units]) => [product.id, { storeId: product.storeId, units: 1e12 - 1 - units }]));
  for (const { claim, command, storeId } of pendingReservations()) {
    if (claim.orderId === exceptSale) continue;
    const sale = orders.find(row => row.storeId === storeId && row.id === claim.orderId);
    if (!sale) throw new Error("card-return/pending");
    for (const { item, delta } of restorations(sale, "lines" in command ? command.lines : undefined)) {
      const space = remaining.get(item.productId);
      if (space?.storeId !== storeId) continue;
      space.units -= Math.round(delta * 1000);
      if (space.units < 0) {
        if (exceptSale) restockBlocked();
        throw new Error("card-return/pending");
      }
    }
  }
}

export function returnStock(sale: Order, lines?: RefundLineInput[]): Change[] {
  const balances = new Map<Product, number>();
  const changes = restorations(sale, lines).map(({ item, delta }) => {
    const product = products.find(p => p.storeId === sale.storeId && p.id === item.productId);
    if (!product || (item.unit != null && item.unit !== product.unit) || delta <= 0 || !fitsUnit(delta, product.unit)) restockBlocked();
    const after = (balances.get(product) ?? Math.round((product.stockQty ?? 0) * 1000)) + Math.round(delta * 1000);
    if (after < 0 || after >= 1e12) restockBlocked();
    balances.set(product, after);
    return { product, delta, reason: "return" as const };
  });
  if (balances.size) checkPendingSpace(balances, sale.id);
  return changes;
}

/** Validate every line, including repeated SKUs, before touching the demo balances. */
export function recordStock(changes: Change[], referenceType: string, referenceId: string) {
  const totals = new Map<Product, number>();
  const entries = changes.map<StockMovement>(({ product, delta, reason, note, transferItem }) => {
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
      ...((referenceType === "manual" || referenceType === "stock_count") && stockCostSnapshot(product)),
      ...(transferItem && { unitCostSnapshot: transferItem.unitCostSnapshot, costRounded: transferItem.costRounded }),
      referenceType, referenceId, createdAt: new Date().toISOString(), createdByUserId: getCurrentUserId() ?? undefined,
    };
  });
  if (changes.some(change => change.delta > 0 && change.reason !== "return")) checkPendingSpace(totals);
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
