import { expect, it } from "vitest";
import { buildCatalog } from "@/features/pos/utils/catalog";
import { searchKey } from "@/utils/searchKey";

it("folds display search across scripts while keeping scanner codes distinct", () => {
  const product = {
    id: "tea", storeId: "shop", categoryId: "drinks", active: true, price: 3, modifierGroupIds: [],
    name: "Green Tea", nameAr: "ٱلشَّـاي ١٢", barcode: "۰۰۷", sku: "أB-٤",
  };
  const { search, codes } = buildCatalog([product]);
  const terms = search.get(product.id);
  expect(terms).toContain(searchKey("الشاي ۱۲"));
  expect(terms).toContain(searchKey(" GREEN tea "));
  expect(terms).toContain(searchKey("اٰb-4"));
  expect(codes.get("أb-4")).toEqual([product]);
  expect(codes.has("اb-4")).toBe(false);
  expect(codes.get("007")).toEqual([product]);
  expect(codes.has("7")).toBe(false);
});
