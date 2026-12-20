import type { Category, Product } from "@/types";
import presets from "../../../backend/resources/catalog-presets.json";
import { uid } from "./_utils";

export type StarterPreset = "blank" | "cafe" | "market" | "bakery";

export const STARTER_PRESETS: StarterPreset[] = ["blank", "cafe", "market", "bakery"];

export function buildPresetSeed(preset: StarterPreset, storeId: string): { categories: Category[]; products: Product[] } {
  if (preset === "blank") return { categories: [], products: [] };
  const seed = presets[preset];
  const categories = seed.categories.map((category, index) => ({
    ...category, id: uid("c"), storeId, sortOrder: index + 1, active: true,
  }));
  const products: Product[] = seed.products.map(({ categoryIndex, productType, ...item }) => ({
    ...item, productType: productType as Product["productType"], id: uid("p"), storeId, unit: "piece",
    categoryId: categories[categoryIndex].id, active: true, modifierGroupIds: [],
  }));
  return { categories, products };
}

/** Heuristic default preset based on the store's businessType (mock helper). */
export function inferPreset(businessType?: string): StarterPreset {
  const s = (businessType ?? "").toLowerCase();
  if (/cafe|coffee|مقهى|قهوة/.test(s)) return "cafe";
  if (/market|grocery|بقالة|سوق/.test(s)) return "market";
  if (/baker|bread|مخبز|فرن/.test(s)) return "bakery";
  return "blank";
}
