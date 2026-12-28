import type { Locale, TranslationKey } from "@/i18n/dictionaries";
import { ApiError } from "@/services/http";
import type { StockCountItem } from "@/types";
import { fitsUnit, readQuantity, readQuantityDraft, toWesternDigits, type QuantityDraft } from "@/utils/numbers";

export interface Draft {
  text: string;
  entry?: QuantityDraft;
  scannedCodes?: string[];
  scanInvalid?: boolean;
  rejected?: boolean;
  pending?: { key: string; index: number };
  stockVersion: number;
  revision: number;
}

export type Drafts = Record<string, Draft>;

export const itemName = (line: StockCountItem, locale: Locale) =>
  (locale === "ar" && line.productNameAr) || line.productName;

export const code = (raw?: string) => raw ? toWesternDigits(raw).trim().toLowerCase() : "";
export const needsCount = (row: StockCountItem) => row.countedQuantity == null || row.atCount == null || row.countedVersion == null;
export const postedBalance = (row: StockCountItem) => Math.round((row.currentQuantity + (row.variance ?? 0)) * 1000) / 1000;
export const blocked = (row: StockCountItem) =>
  needsCount(row) || !row.available || postedBalance(row) < 0 || !fitsUnit(postedBalance(row), row.unit);
export const invalidScan = (row: StockCountItem, draft: Draft) =>
  draft.scanInvalid || draft.scannedCodes?.some(key => key !== code(row.sku) && key !== code(row.barcode));
export const changed = (row: StockCountItem, draft: Draft) =>
  !!draft.rejected || !!draft.scanInvalid || (!draft.pending &&
    (invalidScan(row, draft) || draft.revision !== row.revision || draft.stockVersion !== row.stockVersion));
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
  const current = drafts[row.id]?.text ?? (needsCount(row) ? "0" : String(row.countedQuantity));
  if (row.countedVersion != null && row.countedVersion !== row.stockVersion && !drafts[row.id]) {
    // A saved observation followed by sales cannot be incremented as if it were new.
    return setCount(drafts, row, "", scanned);
  }
  return validCount(current, row) ? setCount(drafts, row, String(readQuantity(current)! + 1), scanned) : drafts;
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
