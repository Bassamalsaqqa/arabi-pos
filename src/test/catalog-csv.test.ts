import { describe, expect, it } from "vitest";
import { parseCatalogCsv, productsToCsv } from "@/features/products/utils/catalogCsv";

describe("catalog CSV", () => {
  it("round-trips quoted text and forces Western digits", () => {
    const csv = productsToCsv([{
      id: "p1", storeId: "s1", categoryId: "c1", name: 'Coffee, "Large"',
      price: 12.5, cost: 4, active: true, soldOut: false, modifierGroupIds: [],
      sku: "\u0661\u0662\u0663", barcode: "\u06F1\u06F2\u06F3", trackStock: false,
    }], [{ id: "c1", storeId: "s1", name: "Drinks", color: "#000000", sortOrder: 0, active: true }]);
    const [row] = parseCatalogCsv(csv);
    expect(row.name).toBe('Coffee, "Large"');
    expect(row.sku).toBe("123");
    expect(row.barcode).toBe("123");
  });

  it("rejects malformed or incomplete templates", () => {
    expect(() => parseCatalogCsv("name,price\nCoffee,10")).toThrow("missing_headers");
    expect(() => parseCatalogCsv('name,category,price\n"Coffee,Drinks,10')).toThrow("invalid_csv");
  });
});
