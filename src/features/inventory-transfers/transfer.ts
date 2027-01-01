import type { Locale } from "@/i18n/dictionaries";
import { ApiError } from "@/services/http";
import type { InventoryTransfer, InventoryTransferItem, InventoryTransferSummary, ProductUnit } from "@/types";
import { readQuantityDraft, fitsUnit, type QuantityDraft } from "@/utils/numbers";

export type EditTransfer = { transfer: InventoryTransfer; onSaved: (saved: InventoryTransfer) => void; onCancel: () => void };

export const itemName = (item: InventoryTransferItem, locale: Locale) =>
  locale === "ar" && item.productNameAr ? item.productNameAr : item.productName;

export function branch(row: InventoryTransferSummary, locale: Locale, source = row.direction === "inbound") {
  if (source) return locale === "ar" && row.sourceStoreNameAr ? row.sourceStoreNameAr : row.sourceStoreName;
  return locale === "ar" && row.destinationStoreNameAr ? row.destinationStoreNameAr : row.destinationStoreName;
}

export function validateUnits(draft: QuantityDraft, max: number, unit?: ProductUnit) {
  const quantity = readQuantityDraft(draft);
  return quantity && fitsUnit(quantity, unit) && quantity <= max ? quantity : null;
}

export function transferError(error: unknown) {
  if (error instanceof ApiError && error.status === 409) return "purchase.changed";
  if ((error instanceof ApiError && Object.keys(error.fields ?? {}).some(key => /\.(scannedCodes|expectedSaleUnit)$/.test(key)))
    || (error instanceof Error && error.message === "transfer/rescan")) return "pos.rescan";
  if ((error instanceof ApiError && (error.fields?.transferCurrency || error.fields?.destinationStoreId))
    || (error instanceof Error && error.message === "transfer/currency")) return "transfer.currency";
  if (error instanceof ApiError && error.status === 422) return "transfer.check";
  return "ledger.retry";
}
