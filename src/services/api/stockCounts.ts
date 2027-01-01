import type { CountStartDraft, CountObservation, CountObservationLine, CountObservationResult, Product, StockCount, StockCountItem } from "@/types";
import { ApiError } from "@/services/http";
import { countSession, observationLines } from "@/services/countObservations";
import { documentScope } from "@/services/preferences";
import { fitsUnit } from "@/utils/numbers";
import { products, stockCounts, stockMovements } from "./mockData";
import { recordStock, scanStillMatches } from "./stock.mock";
import { getCurrentStoreId, getCurrentUserId, ok, uid } from "./_utils";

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
function snapshot(count: StockCount, line: StockCountItem) {
  const product = productOf(line);
  return {
    ...line, ...(count.status === "counting" && product ? {
      productName: product.name, productNameAr: product.nameAr, sku: product.sku, barcode: product.barcode,
    } : {}), currentQuantity: product?.stockQty ?? 0, stockVersion: product ? version(product) : 0,
    available: !!product?.active && !!product.trackStock && product.unit === line.unit,
  };
}
function show(count: StockCount) {
  const items = count.items.map(line => snapshot(count, line));
  return { ...count, items, countedLines: items.filter(i => i.countedQuantity != null).length };
}

// A delayed or interrupted mock response can leave a committed observation unacknowledged.
const pending = new WeakMap<StockCountItem, Set<string>>();

function stageObservation(count: StockCount, { itemId, input }: CountObservationLine) {
  const line = count.items.find(l => l.id === itemId);
  const p = line && productOf(line);
  if (!line || !p) throw new ApiError(404, "MISSING", "Count unavailable");
  const fingerprint = JSON.stringify([documentScope(), getCurrentUserId(), input]);
  const attempts = pending.get(line) ?? new Set<string>();
  let changes: Partial<StockCountItem> | undefined;
  if (!attempts.has(fingerprint)) {
    if (count.status !== "counting") throw new ApiError(409, "CLOSED", "Recount");
    if (input.reviewVersion !== count.reviewVersion) {
      throw new ApiError(422, "RECOUNT", "Recount", { reviewVersion: ["Review the latest submission."] });
    }
    if (!p.active || !p.trackStock || p.unit !== line.unit) throw new ApiError(422, "PRODUCT", "Recount", { product: ["Unavailable"] });
    if (!scanStillMatches(p, input.scannedCodes)) throw new ApiError(422, "SCAN", "Scan changed", { scannedCodes: ["Scan changed"] });
    if (input.revision !== line.revision || input.stockVersion !== version(p) || !fitsUnit(input.countedQuantity, p.unit)) {
      throw new ApiError(422, "RECOUNT", "Recount", { recount: ["Recount"] });
    }
    const atCount = p.stockQty ?? 0;
    changes = {
      productName: p.name, productNameAr: p.nameAr, sku: p.sku, barcode: p.barcode, atCount, countedQuantity: input.countedQuantity,
      countedVersion: input.stockVersion, countedAt: new Date().toISOString(), revision: line.revision + 1,
      variance: Math.round((input.countedQuantity - atCount) * 1000) / 1000,
    };
  }
  return { line, changes, attempts, fingerprint };
}

function record(id: string, entries: CountObservationLine[], single = false) {
  const current = countSession();
  const count = countById(id);
  const result: CountObservationResult = { items: [], stopped: null };
  const staged: ReturnType<typeof stageObservation>[] = [];
  for (const line of observationLines(entries)) {
    try {
      staged.push(stageObservation(count, line));
    } catch (error) {
      if (single || !(error instanceof ApiError) || (error.status !== 409 && error.status !== 422)) throw error;
      result.stopped = { itemId: line.itemId, status: error.status, fields: error.fields ?? {} };
      break;
    }
  }
  // Only success or an expected stop commits the prefix and its retry markers.
  for (const { line, changes, attempts, fingerprint } of staged) {
    if (changes) {
      Object.assign(line, changes);
      attempts.add(fingerprint);
      pending.set(line, attempts);
    }
    result.items.push(snapshot(count, line));
  }
  return ok(result).then(saved => {
    if (!current()) throw new Error("Session changed");
    for (const { attempts, fingerprint } of staged) attempts.delete(fingerprint);
    return saved;
  });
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
  pendingCreate: () => null,
  create: (data: CountStartDraft, retryKey?: string) => {
    if (retryKey !== undefined) throw new Error("Document changed");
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
  updateItem: (id: string, itemId: string, input: CountObservation) =>
    record(id, [{ itemId, input }], true).then(result => result.items[0]),
  updateItems: async (id: string, lines: CountObservationLine[]) => record(id, lines),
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
