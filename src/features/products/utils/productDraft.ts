import type { Product, ProductType, ProductUnit, StoreLocale } from "@/types";
import { catalogName } from "@/utils/catalog";
import { fitsUnit, readMoney, readQuantity, toWesternDigits } from "@/utils/numbers";

export type ProductData = Omit<Product, "id" | "storeId">;
export const units: ProductUnit[] = ["piece", "box", "kg", "liter"];
export const types: ProductType[] = ["retail_item", "prepared_item", "service"];

export function productDraft(product: Product | undefined, locale: StoreLocale) {
  const primary = product ? catalogName(product, locale) : "";
  const english = product?.name ?? "";
  const secondary = locale === "en" ? product?.nameAr ?? "" :
    primary === english && /[\u0600-\u06ff]/.test(primary) ? "" : english;
  return {
    primary, secondary, categoryId: product?.categoryId ?? "",
    description: product?.description ?? "", descriptionAr: product?.descriptionAr ?? "",
    price: product?.price?.toFixed(2) ?? "", cost: product?.cost?.toFixed(2) ?? "",
    barcode: product?.barcode ?? "", sku: product?.sku ?? "", imageUrl: product?.imageUrl ?? "",
    modifierGroupIds: product?.modifierGroupIds ?? [],
    soldOut: product?.soldOut ?? false, active: product?.active ?? true,
    trackStock: product?.trackStock ?? false, opening: "",
    threshold: product?.lowStockThreshold?.toString() ?? "",
    unit: product?.unit ?? "piece", productType: product?.productType ?? "retail_item",
    menuVisible: product?.menuVisible ?? true, menuSortOrder: String(product?.menuSortOrder ?? 0),
  };
}

type Draft = ReturnType<typeof productDraft>;

export function readProduct(draft: Draft, locale: StoreLocale): ProductData | null {
  const price = readMoney(draft.price);
  const cost = draft.cost ? readMoney(draft.cost) : undefined;
  const stockQty = draft.trackStock && draft.opening ? readQuantity(draft.opening) : 0;
  const lowStockThreshold = draft.trackStock && draft.threshold ? readQuantity(draft.threshold) : 0;
  const name = (locale === "ar" && draft.secondary.trim()) || draft.primary.trim();
  const nameAr = (locale === "ar" ? draft.primary : draft.secondary).trim();
  const order = toWesternDigits(draft.menuSortOrder) || "0";
  if (!draft.primary.trim() || price === null || cost === null || !/^-?\d{1,9}$/.test(order) ||
    stockQty == null || lowStockThreshold == null || !fitsUnit(stockQty, draft.unit) || !fitsUnit(lowStockThreshold, draft.unit)) return null;
  return {
    name, nameAr, price, cost, stockQty, lowStockThreshold, unit: draft.unit,
    categoryId: draft.categoryId, productType: draft.productType, active: draft.active, trackStock: draft.trackStock,
    barcode: toWesternDigits(draft.barcode.trim()), sku: toWesternDigits(draft.sku.trim()),
    description: draft.description.trim(), descriptionAr: draft.descriptionAr.trim(),
    imageUrl: draft.imageUrl.trim(), menuVisible: draft.menuVisible, menuSortOrder: Number(order),
    modifierGroupIds: draft.modifierGroupIds, soldOut: draft.soldOut,
  };
}

// Compare to the original form, never to a query result that may have refreshed while editing.
export function productChanges(before: ProductData, after: ProductData): Partial<ProductData> {
  return Object.fromEntries((Object.keys(after) as (keyof ProductData)[])
    .filter(key => key !== "stockQty" && after[key] !== before[key])
    .map(key => [key, after[key]]));
}
