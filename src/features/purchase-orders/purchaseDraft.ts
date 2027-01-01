import type { Product, ProductUnit } from "@/types";
import { fitsUnit, measuredUnit, quantityDraft, readMoney, type QuantityDraft } from "@/utils/numbers";
import { codeKey, matchesCode } from "@/utils/resolveScan";
import { rejected, type ScanIssue } from "./scanIssues";
import { countOf } from "./purchase";

export type DraftLine = {
  productId: string; quantity: QuantityDraft; unit: ProductUnit; estimate?: number; unitCost?: string; scannedCodes?: string[];
};

export type PurchaseDraft = {
  lines: DraftLine[];
  last?: { productId: string; code: string; undo?: { previous?: DraftLine } };
  issues?: ScanIssue[];
};

export function draftLine(product: Product, quantity = measuredUnit(product.unit) ? undefined : 1): DraftLine {
  return { productId: product.id, unit: product.unit ?? "piece", quantity: quantityDraft(product.unit, quantity), estimate: product.costBasis ? undefined : product.cost ?? undefined };
}

export function draftItem(line: DraftLine, cost: string) {
  const quantity = countOf(line.quantity, line.unit);
  const unitCost = readMoney(cost);
  return quantity && unitCost != null ? {
    productId: line.productId, quantity, unitCost, expectedSaleUnit: line.unit,
    ...(line.scannedCodes && { scannedCodes: line.scannedCodes }),
    ...(line.unitCost !== undefined ? { supplierCostEntered: true as const } : {}),
  } : null;
}

export function currentProduct(line: DraftLine, product?: Product): product is Product {
  return !!product?.active && !!product.trackStock && line.unit === (product.unit ?? "piece") &&
    !line.scannedCodes?.some(code => !matchesCode(product, code));
}

// All scans, including consecutive events in a single render, use the latest entered quantity.
export function scanDraft(state: PurchaseDraft, product: Product, raw: string, each: boolean): PurchaseDraft {
  const key = codeKey(raw);
  const previous = state.lines.find(line => line.productId === product.id);
  const line = previous ?? draftLine(product);
  const mode = each ? "each" : "enter";
  if (!previous && state.lines.length >= 200) return rejected(state, raw, "limit", mode);
  // Only the current barcode and SKU can be retained. Never discard a stale alias to fit a new one.
  if (!currentProduct(line, product) || !matchesCode(product, key) ||
    state.lines.some(row => row !== previous && row.scannedCodes?.includes(key))) return rejected(state, raw, "changed", mode);

  const increment = each && !measuredUnit(line.unit);
  let quantity = line.quantity;
  if (increment && previous) {
    const value = countOf(previous.quantity, previous.unit);
    if (value == null || !fitsUnit(value + 1, previous.unit)) return rejected(state, raw, "invalid", mode);
    quantity = quantityDraft(previous.unit, value + 1);
  }
  const next = { ...line, quantity, scannedCodes: [...new Set([...(line.scannedCodes ?? []), key])] };
  return {
    ...state,
    lines: previous ? state.lines.map(row => row === previous ? next : row) : [...state.lines, next],
    last: each ? { productId: product.id, code: raw, undo: increment ? { previous } : undefined } : undefined,
  };
}

export function undoDraftScan(state: PurchaseDraft): PurchaseDraft {
  const { last, lines } = state;
  if (!last?.undo) return state;
  const { previous } = last.undo;
  if (!previous) return { ...state, lines: lines.filter(line => line.productId !== last.productId), last: undefined };
  return {
    ...state, last: { ...last, undo: undefined },
    lines: lines.map(line => line.productId === last.productId
      ? { ...line, quantity: previous.quantity, scannedCodes: previous.scannedCodes } : line),
  };
}
