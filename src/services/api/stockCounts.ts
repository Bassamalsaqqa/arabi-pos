import type { StockCount } from "@/types";
import { products, stockCounts, stockMovements } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const stockCountsApi = {
  list: () => ok(stockCounts.filter((row) => row.storeId === getCurrentStoreId())),
  create: (data: { name: string; type: "full" | "cycle"; notes?: string; productIds?: string[] }) => {
    const sid = getCurrentStoreId();
    const selected = products.filter((p) => p.storeId === sid && p.active && p.trackStock && (data.type === "full" || data.productIds?.includes(p.id)));
    const count: StockCount = {
      id: uid("sc"), storeId: sid, name: data.name, type: data.type, status: "counting", notes: data.notes,
      createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
      items: selected.map((p) => ({ id: uid("sci"), productId: p.id, productName: p.name, sku: p.sku, barcode: p.barcode, unit: p.unit ?? "piece", expectedQuantity: p.stockQty ?? 0 })),
    };
    stockCounts.unshift(count); return ok(count);
  },
  updateItem: (countId: string, itemId: string, countedQuantity: number) => {
    const count = stockCounts.find((row) => row.id === countId)!; const item = count.items.find((row) => row.id === itemId)!;
    item.countedQuantity = countedQuantity; item.variance = Math.round((countedQuantity - item.expectedQuantity) * 1000) / 1000; return ok(count);
  },
  submit: (id: string) => { const count = stockCounts.find((row) => row.id === id)!; count.status = "review"; count.submittedAt = new Date().toISOString(); return ok(count); },
  approve: (id: string) => {
    const count = stockCounts.find((row) => row.id === id)!;
    if (count.status === "approved") return ok(count);
    for (const item of count.items) {
      const delta = item.variance ?? 0; if (!delta) continue;
      const product = products.find((row) => row.id === item.productId)!; product.stockQty = (product.stockQty ?? 0) + delta;
      stockMovements.unshift({ id: uid("sm"), storeId: count.storeId, productId: product.id, productName: product.name, delta, reason: "correction", note: `Stock count: ${count.name}`, createdAt: new Date().toISOString() });
    }
    count.status = "approved"; count.approvedAt = new Date().toISOString(); return ok(count);
  },
  cancel: (id: string) => { const count = stockCounts.find((row) => row.id === id)!; count.status = "cancelled"; return ok(count); },
};
