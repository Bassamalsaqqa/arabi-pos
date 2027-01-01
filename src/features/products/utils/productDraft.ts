import type { Product, ProductType, ProductUnit, StoreLocale } from "@/types";
import { localizedFields, nameDraft } from "@/utils/catalog";
import { fitsUnit, quantityDraft, readMoney, readQuantityDraft, toWesternDigits, type QuantityDraft } from "@/utils/numbers";

export type ProductData = Omit<Product, "id" | "storeId">;
export const units: ProductUnit[] = ["piece", "box", "kg", "liter"];
export const types: ProductType[] = ["retail_item", "prepared_item", "service"];

export function productDraft(product: Product | undefined, locale: StoreLocale) {
  return {
    ...nameDraft(product, locale), categoryId: product?.categoryId ?? "",
    description: product?.description ?? "", descriptionAr: product?.descriptionAr ?? "",
    price: product?.price?.toFixed(2) ?? "", cost: product?.cost?.toFixed(2) ?? "",
    // Blank awaits a decision. Only an explicit "Cost unknown" choice clears the cost.
    newUnitCost: "" as string | null,
    barcode: product?.barcode ?? "", sku: product?.sku ?? "", imageUrl: product?.imageUrl ?? "",
    modifierGroupIds: product?.modifierGroupIds ?? [],
    soldOut: product?.soldOut ?? false, active: product?.active ?? true,
    trackStock: product?.trackStock ?? false, opening: quantityDraft(),
    threshold: product?.lowStockThreshold == null ? quantityDraft() : quantityDraft(product.unit, product.lowStockThreshold),
    reenter: { opening: false, threshold: false },
    unit: product?.unit ?? "piece", productType: product?.productType ?? "retail_item",
    menuVisible: product?.menuVisible ?? true, menuSortOrder: String(product?.menuSortOrder ?? 0),
  };
}

type Draft = ReturnType<typeof productDraft>;

// Changing the sale unit has no conversion ratio. A cleared amount must not silently save as zero.
export function changeProductUnit(draft: Draft, unit: ProductUnit): Draft {
  if (unit === draft.unit) return draft;
  const needsEntry = (key: keyof Draft["reenter"]) => draft[key].text
    ? readQuantityDraft(draft[key]) !== 0 : draft.reenter[key];
  return {
    ...draft, unit, newUnitCost: "", opening: quantityDraft(), threshold: quantityDraft(),
    reenter: { opening: needsEntry("opening"), threshold: needsEntry("threshold") },
  };
}

export function readProduct(draft: Draft, locale: StoreLocale, replaceBasis = false): ProductData | null {
  const price = readMoney(draft.price);
  const costText = replaceBasis ? draft.newUnitCost : draft.cost || null;
  const cost = costText === null ? undefined : readMoney(costText);
  const quantity = (value: QuantityDraft, required: boolean) =>
    draft.trackStock && (value.text || required) ? readQuantityDraft(value) : 0;
  const stockQty = quantity(draft.opening, draft.reenter.opening);
  const lowStockThreshold = quantity(draft.threshold, draft.reenter.threshold);
  const order = toWesternDigits(draft.menuSortOrder) || "0";
  if (!draft.primary.trim() || price === null || cost === null || !/^-?\d{1,9}$/.test(order) ||
    stockQty == null || lowStockThreshold == null || !fitsUnit(stockQty, draft.unit) || !fitsUnit(lowStockThreshold, draft.unit)) return null;
  return {
    ...localizedFields(draft, locale), price, cost, stockQty, lowStockThreshold, unit: draft.unit,
    categoryId: draft.categoryId, productType: draft.productType, active: draft.active, trackStock: draft.trackStock,
    barcode: toWesternDigits(draft.barcode.trim()), sku: toWesternDigits(draft.sku.trim()),
    description: draft.description.trim(), descriptionAr: draft.descriptionAr.trim(),
    imageUrl: draft.imageUrl.trim(), menuVisible: draft.menuVisible, menuSortOrder: Number(order),
    modifierGroupIds: draft.modifierGroupIds, soldOut: draft.soldOut,
  };
}

// Compare to the original form, never to a query result that may have refreshed while editing.
export function productChanges(before: ProductData, after: ProductData): Partial<ProductData> {
  const changes = Object.fromEntries((Object.keys(after) as (keyof ProductData)[])
    .filter(key => key !== "stockQty" && after[key] !== before[key])
    .map(key => [key, after[key]]));
  const unitChanged = before.unit !== after.unit;
  // Tracking off masks the stored threshold as zero. Send the reviewed value even when it's zero.
  if (unitChanged || (!before.trackStock && after.trackStock)) {
    changes.lowStockThreshold = after.lowStockThreshold;
  }
  // The same rounded cents in a new unit still replace the old purchase ratio.
  if (unitChanged && before.costBasis) changes.cost = after.cost;
  return changes;
}
