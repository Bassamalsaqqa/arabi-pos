import { describe, expect, it } from "vitest";
import { productChanges, productDraft, readProduct } from "@/features/products/utils/productDraft";
import { catalogImage } from "@/utils/catalog";
import { buildPresetSeed } from "@/services/api/_starterPresets";
import { products, stockMovements } from "@/services/api/mockData";

describe("catalog editing", () => {
  it("keeps a primary Arabic name when the English translation changes and allows clearing a cost", () => {
    const product = buildPresetSeed("market", "branch").products[0];
    const draft = productDraft(product, "ar");
    expect(draft.primary).toBe("مياه معبأة");
    const before = readProduct(draft, "ar")!;
    const after = readProduct({ ...draft, secondary: "Water", cost: "", opening: "1" }, "ar")!;
    expect(productChanges(before, after)).toStrictEqual({ name: "Water", cost: undefined });
  });

  it("supports a deliberate zero price and leading zeros, including on Arabic-only items", () => {
    const draft = { ...productDraft(undefined, "ar"), primary: "زعتر" };
    expect(readProduct(draft, "ar")).toBeNull();
    const item = readProduct({ ...draft, price: "٠", barcode: "٠٠٥٢" }, "ar");
    expect(item).toMatchObject({ name: "زعتر", nameAr: "زعتر", price: 0, barcode: "0052" });
    expect(readProduct({ ...draft, price: "0.005" }, "ar")).toBeNull();
    expect(readProduct({ ...draft, price: "1", trackStock: true, threshold: "1.1" }, "ar")).toBeNull();
  });

  it("excludes unsafe or oversized inline image schemes and fabricated defaults", () => {
    for (const path of [undefined, "/\\site.test", "//images.test/a", "data:image/png;base64,a", "https://owner:secret@images.test/"]) expect(catalogImage(path)).toBeUndefined();
    expect(catalogImage("/images/coffee.jpg")).toBe("/images/coffee.jpg");
    expect(catalogImage("https://images.test/coffee.jpg")).toBe("https://images.test/coffee.jpg");
    for (const preset of ["market", "cafe", "bakery"] as const) {
      for (const product of buildPresetSeed(preset, "shop").products) {
        expect(product.nameAr).toBeTruthy();
        expect(product.imageUrl).toBeUndefined();
      }
    }
  });

  it("backs every initial demo balance with its opening movement", () => {
    for (const p of products.filter(product => product.trackStock && product.stockQty)) {
      expect(stockMovements.find(row => row.productId === p.id && row.storeId === p.storeId)).toMatchObject({
        reason: "correction", referenceType: "opening", referenceId: p.id, delta: p.stockQty, balanceAfter: p.stockQty,
      });
    }
  });
});
