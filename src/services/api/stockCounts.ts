import type { CountInput, CountObservation, Product, StockCount, StockCountItem } from "@/types";
import { fitsUnit } from "@/utils/numbers";
import { products, stockCounts, stockMovements } from "./mockData";
import { recordStock, scanStillMatches } from "./stock.mock";
import { getCurrentStoreId, ok, uid } from "./_utils";

const records = () => stockCounts.filter(row => row.storeId === getCurrentStoreId());
function countById(id: string) {
  const count = records().find(c => c.id === id);
  if (!count) throw new Error("Count unavailable");
  return count;
}
function productOf(line: StockCountItem) {
  return products.find(p => p.storeId === getCurrentStoreId() && p.id === line.productId);
}
function version(p: Product) {
  return stockMovements.filter(m => m.storeId === p.storeId && m.productId === p.id).length;
}
function show(count: StockCount) {
  const items = count.items.map(line => {
    const product = productOf(line);
    return {
      ...line, ...(count.status === "counting" && product ? {
        productName: product.name, productNameAr: product.nameAr, sku: product.sku, barcode: product.barcode,
      } : {}), currentQuantity: product?.stockQty ?? 0, stockVersion: product ? version(product) : 0,
      available: !!product?.active && !!product.trackStock && product.unit === line.unit,
    };
  });
  return { ...count, items, countedLines: items.filter(i => i.countedQuantity != null).length };
}

export const stockCountsApi = {
  page: (cursor?: string) => {
    const all = records();
    const start = cursor ? all.findIndex(c => c.id === cursor) + 1 : 0;
    const rows = all.slice(start, start + 25).map(({ items, ...count }) =>
      ({ ...count, countedLines: items.filter(i => i.countedQuantity != null).length }));
    return ok({ rows, nextCursor: all.length > start + 25 ? rows[24].id : null });
  },
  get: (id: string) => ok(show(countById(id))),
  create: (data: CountInput) => {
    const sid = getCurrentStoreId();
    const selected = products.filter(p => p.storeId === sid && p.active && p.trackStock &&
      (data.type === "full" || data.productIds?.includes(p.id)));
    if (!selected.length || (data.type === "cycle" && selected.length !== data.productIds?.length)) throw new Error("Check products");
    const open = new Set(records().filter(c => ["counting", "review"].includes(c.status)).flatMap(c => c.items.map(i => i.productId)));
    if (selected.some(p => open.has(p.id))) throw new Error("Count in progress");
    const count: StockCount = {
      id: uid("sc"), storeId: sid, name: data.name, type: data.type, status: "counting", notes: data.notes,
      createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), reviewVersion: 0, totalLines: selected.length, countedLines: 0,
      items: selected.map(p => ({
        id: uid("sci"), productId: p.id, productName: p.name, productNameAr: p.nameAr, sku: p.sku, barcode: p.barcode,
        unit: p.unit ?? "piece", expectedQuantity: p.stockQty ?? 0, currentQuantity: p.stockQty ?? 0,
        revision: 0, available: true, stockVersion: version(p), countedVersion: null,
        countedQuantity: null, atCount: null, variance: null, countedAt: null,
      })),
    };
    stockCounts.unshift(count);
    return ok(show(count));
  },
  updateItem: (id: string, lineId: string, entry: CountObservation) => {
    const count = countById(id);
    const line = count.items.find(l => l.id === lineId);
    const p = line && productOf(line);
    const qty = entry.countedQuantity;
    if (count.status !== "counting" || !line || !p?.active || !p.trackStock || p.unit !== line.unit ||
        entry.revision !== line.revision || entry.stockVersion !== version(p) || !fitsUnit(qty, p.unit) || qty < 0) throw new Error("Recount");
    if (!scanStillMatches(p, entry.scannedCodes)) throw new Error("Scan changed");
    const atCount = p.stockQty ?? 0;
    Object.assign(line, {
      ...entry, productName: p.name, productNameAr: p.nameAr, sku: p.sku, barcode: p.barcode, atCount, currentQuantity: atCount, countedVersion: entry.stockVersion, countedAt: new Date().toISOString(),
      variance: Math.round((qty - atCount) * 1000) / 1000, revision: line.revision + 1,
    });
    return ok({ ...line });
  },
  transition: (id: string, action: "submit" | "reopen" | "cancel" | "approve", reviewVersion: number) => {
    const count = countById(id);
    const next = { approve: "approved", submit: "review", reopen: "counting", cancel: "cancelled" } as const;
    if (count.status === next[action]) return ok(show(count));
    if (["approved", "cancelled"].includes(count.status) || count.reviewVersion !== reviewVersion ||
        (action === "submit" && count.status !== "counting") || (["approve", "reopen"].includes(action) && count.status !== "review")) {
      throw new Error("Review latest count");
    }
    if ((action === "submit" || action === "approve") && count.items.some(i => i.countedQuantity == null || i.atCount == null)) {
      throw new Error("Check quantities");
    }
    const now = new Date().toISOString();
    if (action === "approve") {
      const changes = count.items.map(line => {
        const product = productOf(line);
        if (!product?.active || !product.trackStock || product.unit !== line.unit) throw new Error("Check products");
        return { product, delta: line.variance!, reason: "correction" as const, note: count.name };
      });
      recordStock(changes.filter(row => row.delta !== 0), "stock_count", count.id);
      for (const item of count.items) item.approvedQuantity = productOf(item)?.stockQty;
      count.approvedAt = now;
    } else if (action === "submit") {
      count.reviewVersion++;
      count.submittedAt = now;
    } else if (action === "cancel") count.cancelledAt = now;
    else count.submittedAt = undefined;
    count.status = next[action];
    return ok(show(count));
  },
};
