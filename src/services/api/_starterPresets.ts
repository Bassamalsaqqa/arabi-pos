import type { Category, Product } from "@/types";
import { coffee, juice, sandwich, cake, soda, salad, croissant } from "@/assets/products";
import { uid } from "./_utils";

export type StarterPreset = "blank" | "cafe" | "market" | "bakery";

export const STARTER_PRESETS: StarterPreset[] = ["blank", "cafe", "market", "bakery"];

interface CategorySeed { name: string; color: string; sortOrder: number }
interface ProductSeed {
  name: string; price: number; cost: number; categoryIndex: number; img: string;
  sku: string; barcode: string; trackStock: boolean; stockQty: number; lowStockThreshold: number;
  productType: "retail_item" | "prepared_item";
}

interface PresetDef { categories: CategorySeed[]; products: ProductSeed[] }

const CAFE: PresetDef = {
  categories: [
    { name: "Hot drinks", color: "20 80% 45%", sortOrder: 1 },
    { name: "Cold drinks", color: "212 90% 50%", sortOrder: 2 },
    { name: "Snacks", color: "38 92% 50%", sortOrder: 3 },
  ],
  products: [
    { name: "Espresso", price: 8, cost: 3, categoryIndex: 0, img: coffee, sku: "CAFE-001", barcode: "7290000001011", trackStock: false, stockQty: 0, lowStockThreshold: 0, productType: "prepared_item" },
    { name: "Cappuccino", price: 12, cost: 4, categoryIndex: 0, img: coffee, sku: "CAFE-002", barcode: "7290000001028", trackStock: false, stockQty: 0, lowStockThreshold: 0, productType: "prepared_item" },
    { name: "Iced coffee", price: 13, cost: 4, categoryIndex: 1, img: juice, sku: "CAFE-010", barcode: "7290000001035", trackStock: false, stockQty: 0, lowStockThreshold: 0, productType: "prepared_item" },
    { name: "Sandwich", price: 18, cost: 7, categoryIndex: 2, img: sandwich, sku: "CAFE-020", barcode: "7290000001042", trackStock: false, stockQty: 0, lowStockThreshold: 0, productType: "prepared_item" },
  ],
};

const MARKET: PresetDef = {
  categories: [
    { name: "Beverages", color: "212 90% 50%", sortOrder: 1 },
    { name: "Snacks", color: "38 92% 50%", sortOrder: 2 },
    { name: "Dry goods", color: "168 76% 36%", sortOrder: 3 },
  ],
  products: [
    { name: "Bottled water", price: 4, cost: 1, categoryIndex: 0, img: soda, sku: "MKT-100", barcode: "6281007030011", trackStock: true, stockQty: 96, lowStockThreshold: 24, productType: "retail_item" },
    { name: "Soda can", price: 6, cost: 2, categoryIndex: 0, img: soda, sku: "MKT-101", barcode: "6281007030028", trackStock: true, stockQty: 60, lowStockThreshold: 12, productType: "retail_item" },
    { name: "Chips", price: 5, cost: 2, categoryIndex: 1, img: sandwich, sku: "MKT-200", barcode: "6281007030035", trackStock: true, stockQty: 40, lowStockThreshold: 10, productType: "retail_item" },
    { name: "Biscuits", price: 7, cost: 3, categoryIndex: 1, img: cake, sku: "MKT-201", barcode: "6281007030042", trackStock: true, stockQty: 30, lowStockThreshold: 10, productType: "retail_item" },
    { name: "Rice 1kg", price: 9, cost: 5, categoryIndex: 2, img: salad, sku: "MKT-300", barcode: "6281007030059", trackStock: true, stockQty: 24, lowStockThreshold: 8, productType: "retail_item" },
  ],
};

const BAKERY: PresetDef = {
  categories: [
    { name: "Bread", color: "38 92% 50%", sortOrder: 1 },
    { name: "Pastries", color: "20 80% 45%", sortOrder: 2 },
    { name: "Cakes", color: "286 70% 50%", sortOrder: 3 },
  ],
  products: [
    { name: "Loaf of bread", price: 6, cost: 2, categoryIndex: 0, img: sandwich, sku: "BKY-001", barcode: "7290000002011", trackStock: true, stockQty: 30, lowStockThreshold: 8, productType: "retail_item" },
    { name: "Croissant", price: 9, cost: 3, categoryIndex: 1, img: croissant, sku: "BKY-100", barcode: "7290000002028", trackStock: true, stockQty: 24, lowStockThreshold: 8, productType: "retail_item" },
    { name: "Cinnamon roll", price: 10, cost: 4, categoryIndex: 1, img: croissant, sku: "BKY-101", barcode: "7290000002035", trackStock: true, stockQty: 18, lowStockThreshold: 6, productType: "retail_item" },
    { name: "Chocolate cake", price: 18, cost: 7, categoryIndex: 2, img: cake, sku: "BKY-200", barcode: "7290000002042", trackStock: true, stockQty: 6, lowStockThreshold: 3, productType: "retail_item" },
  ],
};

const PRESETS: Record<Exclude<StarterPreset, "blank">, PresetDef> = {
  cafe: CAFE, market: MARKET, bakery: BAKERY,
};

/** Generates seeded categories + products for a store. Returns empty arrays for blank. */
export function buildPresetSeed(preset: StarterPreset, storeId: string): { categories: Category[]; products: Product[] } {
  if (preset === "blank") return { categories: [], products: [] };
  const def = PRESETS[preset];
  const cats: Category[] = def.categories.map((c) => ({
    id: uid("c"), storeId, name: c.name, color: c.color, sortOrder: c.sortOrder, active: true,
  }));
  const prods: Product[] = def.products.map((p) => ({
    id: uid("p"),
    storeId,
    categoryId: cats[p.categoryIndex].id,
    name: p.name,
    price: p.price,
    cost: p.cost,
    active: true,
    modifierGroupIds: [],
    imageUrl: p.img,
    sku: p.sku,
    barcode: p.barcode,
    trackStock: p.trackStock,
    stockQty: p.stockQty,
    lowStockThreshold: p.lowStockThreshold,
    unit: "piece",
    productType: p.productType,
  }));
  return { categories: cats, products: prods };
}

/** Heuristic default preset based on the store's businessType (mock helper). */
export function inferPreset(businessType?: string): StarterPreset {
  const s = (businessType ?? "").toLowerCase();
  if (/cafe|coffee|مقهى|قهوة/.test(s)) return "cafe";
  if (/market|grocery|بقالة|سوق/.test(s)) return "market";
  if (/baker|bread|مخبز|فرن/.test(s)) return "bakery";
  return "blank";
}
