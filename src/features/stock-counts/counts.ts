import type { Locale, TranslationKey } from "@/i18n/dictionaries";
import { searchKey } from "@/utils/searchKey";
import { ApiError } from "@/services/http";
import type { StockCountItem } from "@/types";
import { fitsUnit, measuredUnit, readQuantity, readQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import { codeKey as code } from "@/utils/resolveScan";

export { code };

export interface Draft {
  text: string;
  reviewVersion?: number;
  entry?: QuantityDraft;
  scannedCodes?: string[];
  scanInvalid?: boolean;
  rejected?: boolean;
  pending?: { key: string; index: number; versioned?: boolean };
  stockVersion: number;
  revision: number;
}

export type Drafts = Record<string, Draft>;

export const itemName = (line: StockCountItem, locale: Locale) =>
  (locale === "ar" && line.productNameAr) || line.productName;

export const needsCount = (row: StockCountItem) => row.countedQuantity == null || row.atCount == null || row.countedVersion == null;
export const blank = (draft?: Draft) => !(draft?.entry?.text || draft?.text);
export const postedBalance = (row: StockCountItem) => Math.round((row.currentQuantity + (row.variance ?? 0)) * 1000) / 1000;
export const blocked = (row: StockCountItem) =>
  needsCount(row) || !row.available || postedBalance(row) < 0 || !fitsUnit(postedBalance(row), row.unit);

// The saved worksheet, including unavailable rows, determines scan ownership.
// A null match is ambiguous. The same SKU and barcode on one row count once.
export function indexCount(items: StockCountItem[]) {
  const codes = new Map<string, StockCountItem | null>();
  const rows = items.map(item => {
    for (const raw of [item.sku, item.barcode]) {
      const key = code(raw);
      if (!key) continue;
      const previous = codes.get(key);
      codes.set(key, previous === undefined || previous === item ? item : null);
    }
    return { item, terms: searchKey([item.productName, item.productNameAr, item.barcode, item.sku].join(" ")) };
  });
  return {
    codes, rows, errors: items.some(blocked),
    missing: items.filter(needsCount).length,
    changedCount: items.filter(item => item.variance).length,
  };
}

// Bring the last scan into view without copying the entire worksheet.
export function countPage(rows: ReturnType<typeof indexCount>["rows"], first: string, limit: number) {
  const page = rows.slice(0, limit);
  const priority = first ? rows.findIndex(({ item }) => item.id === first) : -1;
  if (priority > 0) {
    page.splice(Math.min(priority, limit - 1), 1);
    page.unshift(rows[priority]);
  }
  return page;
}

export const invalidScan = (row: StockCountItem, draft: Draft) =>
  draft.scanInvalid || draft.scannedCodes?.some(key => key !== code(row.sku) && key !== code(row.barcode));
export const changed = (row: StockCountItem, draft: Draft) =>
  !!draft.rejected || !!draft.scanInvalid || (!draft.pending &&
    (invalidScan(row, draft) || draft.revision !== row.revision || draft.stockVersion !== row.stockVersion));
// A scan awaiting its first total is still uncounted. Keep its code for later input.
export const hasEdit = (row: StockCountItem, draft?: Draft) =>
  !!draft && (!!draft.pending || !needsCount(row) || !blank(draft) || changed(row, draft));
export function validCount(text: string, row: StockCountItem) {
  const value = readQuantity(text);
  return value != null && fitsUnit(value, row.unit);
}

// Keep the checkpoint in base units for older tabs and idempotent replays.
export function countText(entry: QuantityDraft) {
  return entry.small ? String(readQuantityDraft(entry) ?? "") : entry.text;
}

export function setCount(drafts: Drafts, row: StockCountItem, value: string | QuantityDraft, scanned?: string) {
  const original = drafts[row.id];
  return {
    ...drafts,
    [row.id]: {
      ...original, revision: original?.revision ?? row.revision, stockVersion: original?.stockVersion ?? row.stockVersion,
      text: typeof value === "string" ? value : countText(value),
      entry: typeof value === "string" ? undefined : value,
      scannedCodes: scanned ? [...new Set([...(original?.scannedCodes ?? []), scanned])] : original?.scannedCodes,
    },
  };
}

export function scanUnit(drafts: Drafts, row: StockCountItem, scanned: string) {
  if (measuredUnit(row.unit)) return drafts;
  const draft = drafts[row.id];
  const current = needsCount(row) && blank(draft) ? "0" : draft?.text ?? String(row.countedQuantity);
  if (row.countedVersion != null && row.countedVersion !== row.stockVersion && !drafts[row.id]) {
    // A saved observation followed by sales cannot be incremented as if it were new.
    return setCount(drafts, row, "", scanned);
  }
  const value = readQuantity(current);
  return value != null && fitsUnit(value + 1, row.unit) ? setCount(drafts, row, String(value + 1), scanned) : drafts;
}

export function countError(error: unknown): TranslationKey {
  if (error instanceof ApiError) {
    if (error.status === 403) return "catalog.denied";
    if (!error.status || error.status >= 500) return "catalog.noSave";
    if (error.fields?.overlap) return "count.conflict";
    if (error.fields?.productIds) return "count.notTracked";
    if (error.fields?.product) return "count.unavailable";
    if (error.fields?.recount || error.fields?.items) return "count.recheck";
    if (error.status === 409 || error.fields?.reviewVersion) return "count.stale";
  }
  if (error instanceof Error && error.message === "Count in progress") return "count.conflict";
  return "catalog.saveFailed";
}
