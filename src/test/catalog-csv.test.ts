import { describe, expect, it } from "vitest";
import { parseCatalogCsv, productsToCsv, decodeCatalog, inspectCsv, mapCatalogRows, catalogExample } from "@/features/products/utils/catalogCsv";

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

  it("requires a complete row and an unambiguous mapping", () => {
    expect(() => parseCatalogCsv("name,category,price\nA,Food")).toThrow("width:2");
    expect(() => parseCatalogCsv("name,category,price,price\nA,Food,1,2")).toThrow("duplicate");
    expect(() => parseCatalogCsv("name,category,price\nA,Food,1,05")).toThrow("width:2");
    expect(() => parseCatalogCsv('name,category,price\n"A"x,Food,1')).toThrow("invalid_csv");
    expect(() => parseCatalogCsv('name,category,price\nA"b",Food,1')).toThrow("invalid_csv");
    expect(() => parseCatalogCsv("name,category,price\n" + "A,Food,1\n".repeat(1001))).toThrow("too_many");
  });

  it("maps Arabic headers, local decimals and exact identifiers with a selected delimiter", () => {
    const sheet = inspectCsv("رمز المتجر;الاسم;الفئة;سعر البيع;الباركود\r\nAB-٠7;قهوة;مشروبات;١٫٠٥;۰۰۰۳");
    expect(sheet.delimiter).toBe(";");
    expect(mapCatalogRows(sheet, ["sku", ...sheet.mapping.slice(1)])[0]).toMatchObject({
      sku: "AB-07", name: "قهوة", barcode: "0003", price: "1.05", category: "مشروبات",
    });
    expect(parseCatalogCsv("name\tcategory\tprice\tsku\nA\tFood\t1.05\t0")[0].sku).toBe("0");
    expect(mapCatalogRows(inspectCsv(catalogExample("Drinks")))[0]).toMatchObject({ category: "Drinks", barcode: "00001234" });
  });

  it("keeps spreadsheet text safe, names intact and prices at two places", () => {
    const csv = productsToCsv([{
      id: "p1", storeId: "s", categoryId: "c", name: "=1+1", nameAr: "حليب ٣", price: 2.5, cost: 0,
      active: true, modifierGroupIds: [], sku: "0017", barcode: "000007",
    }], [{ id: "c", storeId: "s", name: "Food", color: "", sortOrder: 0, active: true }]);
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("2.50");
    expect(csv).toContain("0.00");
    expect(csv).toContain("'000007");
    expect(parseCatalogCsv(csv)[0]).toMatchObject({ name: "=1+1", nameAr: "حليب ٣", barcode: "000007", sku: "0017", price: "2.50" });
    expect(decodeCatalog(new TextEncoder().encode(csv)).encoding).toBe("UTF-8");
    expect(decodeCatalog(new Uint8Array([0xff,0xfe,65,0])).text).toBe("A");
    expect(decodeCatalog(new Uint8Array([0xe3,0xd1,0xcd,0xc8,0xc7])).text).toBe("مرحبا");
  });
});
