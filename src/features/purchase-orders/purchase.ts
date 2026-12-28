import type { PurchaseOrder, PurchaseOrderItem, ProductUnit } from "@/types";
import { ApiError } from "@/services/http";
import { fitsUnit, readQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import type { Locale, TranslationKey } from "@/i18n/dictionaries";

export type PurchaseEdit = { order: PurchaseOrder; onCancel: () => void; onSaved: (value: PurchaseOrder, reviewedItemIds?: string[]) => void };
export const productName = (item: PurchaseOrderItem, locale: Locale) =>
  locale === "ar" && item.productNameAr ? item.productNameAr : item.productName;

export function countOf(draft: QuantityDraft, unit: ProductUnit) {
  if (!draft.text) return 0;
  const value = readQuantityDraft(draft);
  return value !== null && fitsUnit(value, unit) ? value : null;
}

export function purchaseError(error: unknown): TranslationKey {
  if (error instanceof ApiError) {
    const fields = error.fields ?? {};
    if (error.status === 409 || fields.idempotencyKey) return "purchase.changed";
    if (fields.reconcile) return "purchase.review";
    if (fields.billId) return "purchase.linkExisting";
    if (fields.supplierInvoiceNumber || fields.invoiceNumber) return "ledger.duplicate";
    if (fields.supplierCost) return "purchase.costChanged";
    if (fields.billTotal || fields.expectedAmount) return "purchase.amountCheck";
    if (error.status === 422) return "purchase.changedProduct";
  }
  return "ledger.retry";
}
