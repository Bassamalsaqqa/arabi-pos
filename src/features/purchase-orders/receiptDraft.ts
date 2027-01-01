import type { Product, ProductUnit, PurchaseOrderItem } from "@/types";
import { measuredUnit, quantityDraft, type QuantityDraft } from "@/utils/numbers";
import { outstanding, qtyUnits } from "@/utils/purchases";
import { codeKey, resolveScan } from "@/utils/resolveScan";
import { countOf } from "./purchase";

export const differences = ["damaged", "rejected", "backordered"] as const;
export type ReceiptRow = {
  item: PurchaseOrderItem;
  accepted: QuantityDraft;
  damaged: QuantityDraft;
  rejected: QuantityDraft;
  backordered: QuantityDraft;
  unitCost?: string;
  piecesPerScan?: string;
  scannedCodes?: string[];
};
type Problem = "unknown" | "ambiguous" | "changed" | "outside" | "full" | "invalid" | "pack";
export type ReceiptDraft = {
  rows: ReceiptRow[];
  last?: { id: string; code: string; previous?: QuantityDraft; previousCodes?: string[]; added?: number };
  problem?: { code: string; reason: Problem; count: number };
};

export function piecesPerScan(row: ReceiptRow) {
  if (row.item.unit !== "piece" || !row.piecesPerScan) return 1;
  return countOf({ text: row.piecesPerScan, small: false }, "piece") || null;
}

export function quantities(row: ReceiptRow) {
  const { unit } = row.item;
  const [accepted, damaged, rejected, backordered] = [row.accepted, row.damaged, row.rejected, row.backordered].map(q => countOf(q, unit));
  if (accepted == null || damaged == null || rejected == null || backordered == null) return null;
  // Backorders stay open, but cannot also be accepted on the same delivery.
  const remaining = qtyUnits(outstanding(row.item)) - qtyUnits(accepted) - qtyUnits(damaged) - qtyUnits(rejected);
  return { accepted, damaged, rejected, backordered, remaining, available: remaining - qtyUnits(backordered) };
}

export function editRow(draft: ReceiptDraft, id: string, patch: Partial<ReceiptRow>): ReceiptDraft {
  return {
    ...draft,
    rows: draft.rows.map(row => row.item.id === id ? { ...row, ...patch } : row),
    last: draft.last?.id === id && patch.accepted ? undefined : draft.last,
  };
}

export function fillOutstanding(draft: ReceiptDraft): ReceiptDraft {
  return { rows: draft.rows.map(row => {
    const taken = differences.reduce((n, key) => n + qtyUnits(countOf(row[key], row.item.unit) ?? 0), 0);
    return { ...row, accepted: quantityDraft(row.item.unit, Math.max(0, qtyUnits(outstanding(row.item)) - taken) / 1000, row.accepted.small) };
  }) };
}

export function matchReceipt(items: PurchaseOrderItem[], products: Product[], code: string): PurchaseOrderItem | Problem {
  const product = resolveScan(products, code);
  const original = resolveScan(items, code);
  if (product === "ambiguous" || original === "ambiguous") return "ambiguous";
  if (!product) return original ? "changed" : "unknown";
  if (!product.active || !product.trackStock || (original && original.productId !== product.id)) return "changed";
  const item = items.find(line => line.productId === product.id);
  if (!item) return "outside";
  if (item.unit !== (product.unit ?? "piece")) return "changed";
  if (outstanding(item) <= 0) return "full";
  return item;
}

// Run against the latest draft for every event, including scans in the same React batch.
export function applyScan(draft: ReceiptDraft, match: PurchaseOrderItem | Problem, code: string, mode: "enter" | "each" | "one"): ReceiptDraft {
  const reject = (reason: Problem) => ({ ...draft, problem: { code, reason, count: (draft.problem?.count ?? 0) + 1 } });
  if (typeof match === "string") return reject(match);
  const row = draft.rows.find(line => line.item.id === match.id);
  if (!row || (mode === "one" && match.id !== draft.last?.id)) return reject("changed");
  const scannedCodes = [...new Set([...(row.scannedCodes ?? []), codeKey(code)])];
  if (scannedCodes.length > 2) return reject("changed");
  if (mode === "enter" || measuredUnit(match.unit)) return { ...editRow(draft, match.id, { scannedCodes }), last: { id: match.id, code } };
  const current = quantities(row);
  const added = mode === "one" ? 1 : piecesPerScan(row);
  if (!added) return reject("pack");
  if (!current) return reject("invalid");
  if (qtyUnits(added) > current.available) return reject("full");
  return {
    ...editRow(draft, match.id, { scannedCodes, accepted: quantityDraft(match.unit, current.accepted + added) }),
    last: { id: match.id, code, previous: row.accepted, previousCodes: row.scannedCodes, added },
  };
}

export function undoScan(draft: ReceiptDraft): ReceiptDraft {
  const { last } = draft;
  if (!last?.previous) return draft;
  return { ...editRow(draft, last.id, { accepted: last.previous, scannedCodes: last.previousCodes }), last: { id: last.id, code: last.code } };
}

type Total = { ordered: number; accepted: number; rejected: number; damaged: number; left: number; invalid: boolean };
export function receiptTotals(items: PurchaseOrderItem[], rows: ReceiptRow[]) {
  const byId = new Map(rows.map(row => [row.item.id, row]));
  const totals = new Map<ProductUnit, Total>();
  for (const item of items) {
    const total = totals.get(item.unit) ?? { ordered: 0, accepted: 0, rejected: 0, damaged: 0, left: 0, invalid: false };
    const row = byId.get(item.id);
    const q = row && quantities(row);
    if (row && (!q || q.available < 0)) total.invalid = true;
    total.ordered += qtyUnits(item.orderedQuantity);
    total.accepted += qtyUnits(item.acceptedQuantity) + qtyUnits(q?.accepted ?? 0);
    total.rejected += qtyUnits(item.rejectedQuantity) + qtyUnits(q?.rejected ?? 0);
    total.damaged += qtyUnits(item.damagedQuantity) + qtyUnits(q?.damaged ?? 0);
    total.left += q?.remaining ?? qtyUnits(outstanding(item));
    totals.set(item.unit, total);
  }
  return totals;
}
