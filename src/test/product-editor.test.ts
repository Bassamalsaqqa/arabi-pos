import { describe, expect, it } from "vitest";
import { changeProductUnit, productChanges, productDraft, readProduct } from "@/features/products/utils/productDraft";
import { quantityDraft } from "@/utils/numbers";
import { catalogImage } from "@/utils/catalog";
import { buildPresetSeed } from "@/services/api/_starterPresets";
import { products, stockMovements } from "@/services/api/mockData";

describe("catalog editing", () => {
  it("keeps a primary Arabic name when the English translation changes and allows clearing a cost", () => {
    const product = buildPresetSeed("market", "branch").products[0];
    const draft = productDraft(product, "ar");
    expect(draft.primary).toBe("مياه معبأة");
    const before = readProduct(draft, "ar")!;
    const after = readProduct({ ...draft, secondary: "Water", cost: "", opening: quantityDraft(draft.unit, 1) }, "ar")!;
    expect(productChanges(before, after)).toStrictEqual({ name: "Water", cost: undefined });
  });

  it("supports a deliberate zero price and leading zeros, including on Arabic-only items", () => {
    const draft = { ...productDraft(undefined, "ar"), primary: "زعتر" };
    expect(readProduct(draft, "ar")).toBeNull();
    const item = readProduct({ ...draft, price: "٠", barcode: "٠٠٥٢" }, "ar");
    expect(item).toMatchObject({ name: "زعتر", nameAr: "زعتر", price: 0, barcode: "0052" });
    expect(readProduct({ ...draft, price: "0.005" }, "ar")).toBeNull();
    expect(readProduct({ ...draft, price: "1", trackStock: true, threshold: quantityDraft("piece", 1.1) }, "ar")).toBeNull();
  });

  it.each(["piece", "box"] as const)("requires whole %s counts and fresh entries after changing the sale unit", unit => {
    const draft = { ...productDraft(undefined, "en"), unit, primary: "Tea", price: "1", trackStock: true,
      opening: quantityDraft(unit, 2), threshold: quantityDraft(unit, 1) };
    expect(readProduct(draft, "en")).toMatchObject({ stockQty: 2, lowStockThreshold: 1 });
    for (const key of ["opening", "threshold"]) {
      expect(readProduct({ ...draft, [key]: quantityDraft(unit, 0.5) }, "en")).toBeNull();
    }
    const changed = changeProductUnit(changeProductUnit(draft, "kg"), "liter");
    expect(changed.opening).toEqual({ text: "", small: false });
    expect(changed.threshold).toEqual({ text: "", small: false });
    const entered = { ...changed, opening: { text: "٢٥٠", small: true } };
    expect(readProduct(entered, "en")).toBeNull();
    expect(readProduct({ ...entered, threshold: { text: "0.125", small: false } }, "en"))
      .toMatchObject({ unit: "liter", stockQty: 0.25, lowStockThreshold: 0.125 });
    expect(readProduct({ ...entered, threshold: { text: "0", small: true } }, "en")?.lowStockThreshold).toBe(0);
  });

  it.each([["liter", 12], ["kg", 15]] as const)("saves and reopens %s with a three-unit alert", (unit, stockQty) => {
    const draft = changeProductUnit(productDraft(undefined, "en"), unit);
    const saved = readProduct({ ...draft, primary: "Test", price: "12.50", cost: "4.25", trackStock: true,
      opening: { ...draft.opening, text: String(stockQty) }, threshold: { ...draft.threshold, text: "3" } }, "en")!;
    expect(saved).toMatchObject({ unit, price: 12.5, cost: 4.25, stockQty, lowStockThreshold: 3 });
    const edit = productDraft({ ...saved, id: "test", storeId: "s" }, "en");
    expect(edit.threshold).toEqual({ text: "3", small: false });
    expect(edit.cost).toBe("4.25");
    expect(edit.price).toBe("12.50");
    const converted = readProduct({ ...edit, threshold: quantityDraft(unit, 3, true) }, "en")!;
    expect(productChanges(readProduct(edit, "en")!, converted)).toStrictEqual({});
  });

  it("resets a hidden threshold in the same update as a sale unit change", () => {
    const draft = productDraft({ ...products[0], unit: "kg", trackStock: false, stockQty: 0, lowStockThreshold: 0.125 }, "en");
    const changed = changeProductUnit(draft, "box");
    expect(productChanges(readProduct(draft, "en")!, readProduct(changed, "en")!))
      .toStrictEqual({ unit: "box", lowStockThreshold: 0 });
    expect(readProduct({ ...changed, trackStock: true }, "en")).toBeNull();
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
